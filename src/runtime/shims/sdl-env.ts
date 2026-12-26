export const SDL_BENIGN_CRC_REGEX = /SDL silent error:\s*Unexpected controller element crc/i;

export function stripSdlControllerCrc(text: string): string {
  if (typeof text !== 'string' || !/crc:/i.test(text)) return text;
  return text
    .split(/\r?\n/)
    .map((line) => {
      if (!/crc:/i.test(line)) return line;
      return line
        .replace(/(?:^|,)crc:[^,\r\n]*/gi, '')
        .replace(/^,+/, '')
        .replace(/,+/g, ',');
    })
    .join('\n');
}
