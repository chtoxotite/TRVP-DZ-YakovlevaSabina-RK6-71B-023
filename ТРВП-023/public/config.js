globalThis.appConfig = {
  host: '127.0.0.1',
  port: 3000,

  getUrl(port = this.port) {
    let host = this.host;
    if (host === '0.0.0.0') host = '127.0.0.1';
    if (host === '::') host = '::1';
    if (host.includes(':')) host = `[${host}]`;
    return `http://${host}:${port}/`;
  }
};
