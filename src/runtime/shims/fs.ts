import { vfs } from '../vfs';

export const existsSync = vfs.existsSync;
export const readFileSync = vfs.readFileSync;
export const writeFileSync = vfs.writeFileSync;
export const appendFileSync = vfs.appendFileSync;
export const mkdirSync = vfs.mkdirSync;
export const readdirSync = vfs.readdirSync;
export const statSync = vfs.statSync;
export const unlinkSync = vfs.unlinkSync;
export const renameSync = vfs.renameSync;
export const rmSync = vfs.rmSync;
export const promises = vfs.promises;

export default vfs;
