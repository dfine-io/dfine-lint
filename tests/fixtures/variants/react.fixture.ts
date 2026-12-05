// react — a .ts file holds no components: a nested function returning (a + b) is plain code.
import { useEffect, useState } from "react";

export function outer(a: number, b: number) {
  const inner = () => {
    return (a + b);
  };
  return inner();
}

// POSITIVE: a custom hook in a .ts file runs its effects like a component does
export function useReset(id: string) {
  const [facts, setFacts] = useState({ seen: false });
  useEffect(() => {
    setFacts({ seen: false }); // EXPECT: react
  }, [id]);
  return facts;
}
