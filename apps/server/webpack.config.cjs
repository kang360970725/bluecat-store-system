module.exports = (options) => ({
  ...options,
  externals: options.externals.map((external) => {
    if (typeof external !== 'function') return external;
    return (context, callback) => {
      // The workspace package exports TypeScript and must be resolved at build time.
      if (context.request === '@bluecat/shared') return callback();
      return external(context, callback);
    };
  })
});
