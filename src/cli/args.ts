export interface Parsed {
  positional: string[];
  flags: Record<string, string | true>;
}

/** `--key value`, `--key=value`, `--flag` 정도만 지원하는 최소 파서. */
export function parseArgs(argv: string[], booleanFlags: string[] = []): Parsed {
  const positional: string[] = [];
  const flags: Record<string, string | true> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      if (eq > 0) flags[a.slice(2, eq)] = a.slice(eq + 1);
      else {
        const key = a.slice(2);
        const next = argv[i + 1];
        if (!booleanFlags.includes(key) && next !== undefined && !next.startsWith('--')) {
          flags[key] = next;
          i++;
        } else flags[key] = true;
      }
    } else positional.push(a);
  }
  return { positional, flags };
}
