import {
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  lstatSync,
  realpathSync
} from 'node:fs';
import { homedir } from 'node:os';
import { randomBytes } from 'node:crypto';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

export const root = fileURLToPath(new URL('../../', import.meta.url));
const dir = join(homedir(), '.local/state/bluecat-handover-uat');
const data = join(dir, 'data');
const socket = join(dir, 'uat.sock');
const config = join(dir, 'instance.json');
const db = 'bluecat_handover_uat';
const base = process.env.MYSQL_UAT_HOME || '/opt/homebrew/opt/mysql@8.0';
const daemon = [
  '--no-defaults',
  '--basedir=' + base,
  '--datadir=' + data,
  '--socket=' + socket,
  '--pid-file=' + dir + '/uat.pid',
  '--skip-networking',
  '--mysqlx=0',
  '--skip-log-bin',
  '--secure-file-priv=NULL',
  '--local-infile=0',
  '--log-error=' + dir + '/mysql.log'
];
const client = [
  '--no-defaults',
  '--protocol=SOCKET',
  '--socket=' + socket,
  '--user=root',
  '--batch',
  '--skip-column-names'
];
function mysql(program, args, input = '', password = '') {
  try {
    return execFileSync(join(base, 'bin', program), args, {
      input,
      encoding: 'utf8',
      stdio: 'pipe',
      env: {
        PATH: process.env.PATH,
        HOME: dir,
        MYSQL_PWD: password,
        MYSQL_TEST_LOGIN_FILE: join(dir, 'disabled')
      }
    }).trim();
  } catch {
    throw new Error(
      '验收 MySQL 操作失败，请核对本机安装和 ' + dir + '/mysql.log'
    );
  }
}
function verify(password, username = 'root') {
  const rows = mysql(
    'mysql',
    [...client, '--user=' + username],
    'SELECT @@datadir, @@skip_networking, @@socket;',
    password
  ).split('\t');
  if (
    realpathSync(rows[0]) !== realpathSync(data) ||
    rows[1] !== '1' ||
    rows[2] !== socket
  )
    throw new Error('不是专用验收实例，已停止');
}
function instance() {
  if (!existsSync(config)) throw new Error('请先运行 pnpm handover:db');
  for (const file of [dir, config, data]) {
    const stat = lstatSync(file);
    if (
      stat.isSymbolicLink() ||
      stat.uid !== process.getuid() ||
      stat.mode & 0o077
    )
      throw new Error('验收目录权限异常');
  }
  return JSON.parse(readFileSync(config, 'utf8'));
}
function url(user, password) {
  return (
    'mysql://' +
    user +
    ':' +
    password +
    '@localhost:3306/' +
    db +
    '?socket=' +
    encodeURIComponent(socket)
  );
}
export function runtimeUrl() {
  const { app } = instance();
  verify(app, 'handover_app');
  return url('handover_app', app);
}
function prisma(args, connection) {
  execFileSync(
    resolve(root, 'node_modules/.bin/prisma'),
    args.concat('--schema', 'prisma/handover/schema.prisma'),
    {
      cwd: root,
      env: {
        HOME: homedir(),
        PATH: process.env.PATH,
        HANDOVER_UAT_URL: connection,
        PRISMA_HIDE_UPDATE_MESSAGE: 'true'
      },
      stdio: 'inherit'
    }
  );
}
function prepare() {
  process.umask(0o077);
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const secret = () => randomBytes(32).toString('hex');
    const admin = secret(),
      app = secret();
    mkdirSync(data, { mode: 0o700 });
    mysql('mysqld', [...daemon, '--initialize-insecure']);
    mysql('mysqld', [...daemon, '--daemonize']);
    verify('');
    mysql(
      'mysql',
      client,
      `ALTER USER 'root'@'localhost' IDENTIFIED BY '${admin}';
     CREATE DATABASE ${db} CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
     CREATE USER 'handover_app'@'localhost' IDENTIFIED BY '${app}';`
    );
    writeFileSync(config, JSON.stringify({ admin, app }), {
      flag: 'wx',
      mode: 0o600
    });
  }
  const { admin } = instance();
  if (!existsSync(socket)) mysql('mysqld', [...daemon, '--daemonize']);
  verify(admin);
  const connection = url('root', admin);
  prisma(['generate'], connection);
  prisma(['migrate', 'deploy'], connection);
  mysql(
    'mysql',
    client,
    `GRANT SELECT,INSERT,UPDATE ON ${db}.uat_round TO 'handover_app'@'localhost';
 GRANT SELECT,INSERT,UPDATE ON ${db}.uat_line TO 'handover_app'@'localhost';
 GRANT SELECT,INSERT,UPDATE ON ${db}.uat_duty TO 'handover_app'@'localhost';
 GRANT SELECT,INSERT ON ${db}.uat_duty_change TO 'handover_app'@'localhost';
 GRANT SELECT,INSERT,UPDATE(image) ON ${db}.uat_evidence_payload TO 'handover_app'@'localhost';
 GRANT SELECT,INSERT ON ${db}.uat_evidence TO 'handover_app'@'localhost';
 GRANT SELECT,INSERT,UPDATE ON ${db}.uat_finance_form TO 'handover_app'@'localhost';
 GRANT SELECT,INSERT,UPDATE ON ${db}.uat_alert TO 'handover_app'@'localhost';
 GRANT SELECT,INSERT ON ${db}.uat_work_event TO 'handover_app'@'localhost';
 GRANT SELECT,INSERT ON ${db}.uat_reconciliation TO 'handover_app'@'localhost';
 GRANT SELECT,INSERT ON ${db}.uat_receipt TO 'handover_app'@'localhost';`,
    admin
  );
  runtimeUrl();
  console.log('独立验收库已就绪，仅本机套接字可用。');
}
if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  if (process.argv[2] === 'stop') {
    const { admin } = instance();
    verify(admin);
    mysql('mysqladmin', client.slice(0, 4).concat('shutdown'), '', admin);
  } else prepare();
}
