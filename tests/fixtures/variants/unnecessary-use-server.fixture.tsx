"use server";
// unnecessary-use-server — a file whose only action is a nameless default export is checked too.
// EXPECT: unnecessary-use-server@1

export default async (value: number) => value + 1;
