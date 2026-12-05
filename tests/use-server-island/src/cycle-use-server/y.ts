import { x } from "./x";
import { first } from "./s1";
export const y = (): number => x;
export const useFirst = (): Promise<number> => first(x);
