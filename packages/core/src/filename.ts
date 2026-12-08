import { createHash } from 'node:crypto';

const WINDOWS_RESERVED = /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\..*)?$/iu;
const ILLEGAL = /[<>:"/\\|?*\u0000-\u001F]/gu;

export function safeFilename(value: string, maxLength = 180): string {
  let output = value.normalize('NFKC').replace(ILLEGAL, ' ').replace(/\s+/gu, ' ').trim();
  output = output.replace(/[. ]+$/gu, '');
  if (!output) output = 'untitled';
  if (WINDOWS_RESERVED.test(output)) output = `_${output}`;
  if (output.length > maxLength) {
    const suffix = createHash('sha256').update(output).digest('hex').slice(0, 8);
    output = `${output.slice(0, Math.max(1, maxLength - 10)).trimEnd()}-${suffix}`;
  }
  return output;
}

export function uniqueFilename(base: string, used: ReadonlySet<string>, extension = '.txt'): string {
  const cleanBase = safeFilename(base);
  const cleanExt = extension.startsWith('.') ? extension : `.${extension}`;
  let candidate = `${cleanBase}${cleanExt}`;
  let index = 2;
  while (used.has(candidate.toLocaleLowerCase('en-US'))) {
    candidate = `${cleanBase} (${index})${cleanExt}`;
    index += 1;
  }
  return candidate;
}
