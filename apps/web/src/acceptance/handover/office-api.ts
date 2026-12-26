import { basePath } from './floor-client';
export async function officeRequest(scope: string, body?: object) {
  const resp = await fetch(basePath + '/office/' + scope, {
    method: body ? 'POST' : 'GET',
    headers: {
      'X-Bluecat-Uat': 'floor-v1',
      'Content-Type': 'application/json',
      'X-Uat-Operator':
        document.querySelector<HTMLMetaElement>('meta[name=uat-operator]')
          ?.content ?? ''
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(10000)
  });
  const result = await resp.json();
  if (!resp.ok) throw new Error(result.message);
  return result;
}
