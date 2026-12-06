// any-propagation — flags any spreading via assignment / return / member-access / call.
const anyVal: any = 1;
const anyFn: any = () => 1;

// POSITIVE: var decl initialized from any-typed expr
export const a1 = anyVal; // EXPECT: any-propagation

// POSITIVE: member access on any-typed expr (any assignment and any member access)
export const a2 = anyVal.foo; // EXPECT: any-propagation // EXPECT: any-propagation

// POSITIVE: call on any-typed identifier (any assignment and any-typed call)
export const a3 = anyFn(); // EXPECT: any-propagation // EXPECT: any-propagation

// POSITIVE: a named function that returns any, whether or not the typescript rule runs
export function a4() {
  return anyVal; // EXPECT: any-propagation
}

// POSITIVE: a returned member access on any is reported once, as the member access
export const a4b = (r: { v: typeof anyVal }) => r.v.foo; // EXPECT: any-propagation

// POSITIVE: a method call on any (any assignment and any member access; the call itself is not reported)
export const a5 = anyVal.m(); // EXPECT: any-propagation // EXPECT: any-propagation

// POSITIVE: a named async function infers Promise<any>
export async function a6() {
  return anyVal; // EXPECT: any-propagation
}

// POSITIVE: an arrow's expression body returns any
export const a7 = () => anyVal; // EXPECT: any-propagation

// NEGATIVE: JSON.parse is exempt (boundary)
export const n1 = JSON.parse("{}");

// NEGATIVE: explicit return type safely contains the any
export function n2(): any {
  return anyVal;
}

// NEGATIVE: typed value, not any
const typed = 1;
export const n3 = typed;

// NEGATIVE: Reflect.get is exempt (boundary)
export const n4 = Reflect.get({}, "x");

// NEGATIVE: any lib receiver that returns any by design is exempt, not only JSON and Reflect.get
export const n6 = Reflect.apply(Math.max, undefined, [1, 2]);

// NEGATIVE: a catch variable typed any is exempt in all four checks (assignment, member access, call, return)
export function n7() {
  try {
    return 1;
  } catch (e: any) {
    const copy = e;
    void copy;
    void e.message;
    e();
    return e;
  }
}

// NEGATIVE: a getter's return type contains the any
export class N9 {
  get v(): number {
    return anyVal;
  }
}

// NEGATIVE: a dynamic import() is no any-typed call
export const n8 = import("./any-propagation.fixture");
