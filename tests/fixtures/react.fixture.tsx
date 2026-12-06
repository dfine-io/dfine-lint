// react — nested-component, setState-in-effect, <button> without type.
import React, { useEffect, useState } from "react";

// NEGATIVE: a setter fed from a deep dependency path syncs that dependency
export function DeepSync({ props }: { props: { user: { id: string } } }) {
  const [id, setId] = useState("");
  useEffect(() => {
    setId(props.user.id);
  }, [props.user.id]);
  return id;
}

// POSITIVE: a setter fed from a sibling of the dependency path syncs nothing the effect depends on
export function SiblingSet({ props }: { props: { user: { id: string }; other: string } }) {
  const [v, setV] = useState("");
  useEffect(() => {
    setV(props.other); // EXPECT: react
  }, [props.user.id]);
  return v;
}

// NEGATIVE: a dependency behind a non-null assertion still names its root
export function AssertedSync({ config }: { config?: { v: string } }) {
  const [v, setV] = useState("");
  useEffect(() => {
    setV(config!.v);
  }, [config!.v]);
  return v;
}

// POSITIVE: <button> without a type attribute
export function Btn() {
  return <button>Click</button>; // EXPECT: react
}

// POSITIVE: component defined inside render
export function Outer() {
  const Inner = () => { // EXPECT: react
    return <span />;
  };
  return (
    <div>
      <Inner />
    </div>
  );
}

// POSITIVE: a component mounted inside a .map callback is rebuilt, and remounted, on every render
export function Mapped({ ids }: { ids: number[] }) {
  return <ul>{ids.map((id) => {
    const Row = () => <li>{id}</li>; // EXPECT: react
    return <Row key={id} />;
  })}</ul>;
}

// NEGATIVE: useMemo keeps what its callback defines across renders
export function Memoized() {
  const view = React.useMemo(() => {
    const Inner = () => <i />;
    return <Inner />;
  }, []);
  return view;
}

// POSITIVE: a mounted component returns JSX from a branch, and one is assigned instead of declared
export function Branchy({ on }: { on: boolean }) {
  const Inner = () => { // EXPECT: react
    if (on) return <b />;
    return null;
  };
  let Cell: React.FC;
  Cell = () => <td />; // EXPECT: react
  return <><Inner /><Cell /></>;
}

// POSITIVE: a setter called in a return statement still runs in the effect
export function ReturnSet({ id }: { id: string }) {
  const [facts, setFacts] = useState({ seen: false });
  useEffect(() => {
    return setFacts({ seen: true }); // EXPECT: react
  }, [id]);
  return facts;
}

// The outer Row is called, the inner Row of the same name is mounted: only the mounted symbol counts
export function Shadow() {
  const Row = () => <li />;
  const list = [1].map(() => {
    const Row = () => <b />; // EXPECT: react
    return <Row />;
  });
  return <ul>{list}{Row()}</ul>;
}

// POSITIVE: a component handed over as a component-typed prop or to createElement is mounted as well
declare function Route(props: { component: React.ComponentType }): React.ReactNode;
export function Routes() {
  const Page = () => <main />; // EXPECT: react
  const Panel = () => <aside />; // EXPECT: react
  return <><Route component={Page} />{React.createElement(Panel)}</>;
}

// NEGATIVE: a factory defines the component once; the component it returns mounts that same one each render
export function makeList() {
  const Item = () => <li />;
  return function List() {
    return <ul><Item /></ul>;
  };
}

// NEGATIVE: a render prop is called, not mounted, so it holds no component identity
declare function List(props: { render: (n: number) => React.ReactNode }): React.ReactNode;
export function Rows() {
  return <List render={(n) => { return <li>{n}</li>; }} />;
}

// NEGATIVE: a render helper called as a function is never mounted, so it never remounts
export function Rows2({ ids }: { ids: number[] }) {
  const row = (n: number) => {
    return <li>{n}</li>;
  };
  return <ul>{ids.map(row)}{row(0)}</ul>;
}

// POSITIVE: a component defined inside a class component's render method
export class Legacy extends React.Component {
  render() {
    const Cell = () => <td />; // EXPECT: react
    return <Cell />;
  }
}

// NEGATIVE: button with explicit type
export function OkBtn() {
  return <button type="button">Click</button>;
}

// NEGATIVE: an effect that syncs its dependency into state through a shorthand is guarded
export function Sync({ value }: { value: string }) {
  const [form, setForm] = useState({ value });
  useEffect(() => {
    setForm({ value });
  }, [value]);
  return form;
}

// POSITIVE: an effect sets a value it does not derive from its dependencies, with no condition
export function Reset({ id }: { id: string }) {
  const [facts, setFacts] = useState({ id: "", seen: false });
  useEffect(() => {
    setFacts({ id: "none", seen: false }); // EXPECT: react
  }, [id]);
  return facts;
}

// NEGATIVE: a setter inside a nested object method runs later, not in the effect
export function Deferred({ id }: { id: string }) {
  const [facts, setFacts] = useState({ seen: false });
  useEffect(() => {
    const api = { mark() { setFacts({ seen: true }); } };
    window.addEventListener("focus", api.mark);
    return () => window.removeEventListener("focus", api.mark);
  }, [id]);
  return facts;
}

// NEGATIVE: a setter behind an early return or inside an if branch is guarded by that condition
export function Guarded({ id, open }: { id: string; open: boolean }) {
  const [facts, setFacts] = useState({ seen: false });
  useEffect(() => {
    if (!open) return;
    setFacts({ seen: true });
  }, [id, open]);
  useEffect(() => {
    if (id) setFacts({ seen: false });
  }, [id]);
  useEffect(() => {
    open && setFacts({ seen: true });
  }, [open]);
  return facts;
}

// NEGATIVE: a spread whose type requires `type` sets it
export function SpreadBtn(props: { type: "button" | "submit" }) {
  return <button {...props}>Click</button>;
}

// POSITIVE: a spread whose `type` is optional may leave it out
export function OptionalSpreadBtn(props: { type?: "button" }) {
  return <button {...props}>Click</button>; // EXPECT: react
}
