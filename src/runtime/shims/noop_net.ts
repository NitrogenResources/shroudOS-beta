export const createServer = () => {
  throw new Error('Networking server APIs are unavailable in browser builds');
};
export const createSocket = () => {
  throw new Error('UDP sockets are unavailable in browser builds');
};
export const runInNewContext = () => {
  throw new Error('node:vm is unavailable in browser builds');
};
export default { createServer, createSocket, runInNewContext };
