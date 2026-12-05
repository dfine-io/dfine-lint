// react — a custom hook in a .ts file runs the effect checks a component's effects get.
import { useEffect, useState } from "react";

// POSITIVE: an unguarded setter in a hook's effect
export function useReset(id: string) {
  const [facts, setFacts] = useState({ seen: false });
  useEffect(() => {
    setFacts({ seen: false }); // EXPECT: react
  }, [id]);
  return facts;
}
