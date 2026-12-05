import { y } from "./y";
import { second } from "./s2";
export const x = 1;
export const useY = (): Promise<number> => second(y());
