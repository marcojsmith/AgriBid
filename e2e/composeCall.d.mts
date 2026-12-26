export function composeCall(
  env: Record<string, string | undefined>,
  file: string,
  args: string[]
): { args: string[]; env: Record<string, string | undefined> };
