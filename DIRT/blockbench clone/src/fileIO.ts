export function downloadTextFile(filename: string, content: string, mime = 'application/json') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadJsonFile(filename: string, data: unknown) {
  downloadTextFile(filename, JSON.stringify(data, null, 2) + '\n', 'application/json');
}

export function downloadWavBase64(filename: string, wavBase64: string) {
  const bin = atob(wavBase64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const blob = new Blob([bytes], { type: 'audio/wav' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export type DetectedJsonKind =
  | 'geometry'
  | 'animation'
  | 'structure'
  | 'vhs_tape'
  | 'biome'
  | 'dimension'
  | 'ui'
  | 'event'
  | 'sys_logs'
  | 'achievements'
  | 'block'
  | 'entity'
  | 'item'
  | 'particle'
  | 'recipe'
  | 'item_transforms'
  | 'unknown';

export function detectJsonKind(filename: string, parsed: unknown): DetectedJsonKind {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.animation.json')) return 'animation';
  if (lower.endsWith('.geo.json')) return 'geometry';

  if (Array.isArray(parsed)) {
    if (
      lower.includes('achievement') ||
      (parsed.length > 0 &&
        typeof parsed[0] === 'object' &&
        parsed[0] !== null &&
        'id' in parsed[0] &&
        'title' in parsed[0] &&
        'category' in parsed[0])
    ) {
      return 'achievements';
    }
    if (
      parsed.length > 0 &&
      typeof parsed[0] === 'object' &&
      parsed[0] !== null &&
      'id' in parsed[0] &&
      ('category' in parsed[0] || 'maxStack' in parsed[0] || 'toolType' in parsed[0])
    ) {
      return 'item';
    }
    return 'unknown';
  }

  if (!parsed || typeof parsed !== 'object') return 'unknown';
  const obj = parsed as Record<string, unknown>;

  if ('velum:geometry' in obj || 'bones' in obj || 'elements' in obj || 'geometry' in obj) {
    return 'geometry';
  }
  if ('animations' in obj && typeof obj.animations === 'object') {
    return 'animation';
  }
  if ('particle_effect' in obj) {
    return 'particle';
  }
  if ('result' in obj && ('pattern' in obj || 'ingredients' in obj)) {
    return 'recipe';
  }
  if ('palette' in obj && 'blocks' in obj && 'size' in obj) {
    return 'structure';
  }
  if ('tapeId' in obj && 'stage' in obj && 'cameras' in obj && 'actors' in obj) {
    return 'vhs_tape';
  }
  if ('floorBlock' in obj && 'wallBlock' in obj && 'ceilingHeight' in obj) {
    return 'biome';
  }
  if ('defaultBiome' in obj && ('lightsOutEnabled' in obj || 'halfExtent' in obj)) {
    return 'dimension';
  }
  if ('elements' in obj && Array.isArray(obj.elements) && 'width' in obj && 'height' in obj) {
    return 'ui';
  }
  if ('triggerType' in obj && ('screenEffect' in obj || 'soundKey' in obj)) {
    return 'event';
  }
  if ('logs' in obj && Array.isArray(obj.logs) && 'dimensions' in obj) {
    return 'sys_logs';
  }
  if (
    lower.includes('item_transforms') ||
    ('firstPerson' in obj && 'thirdPerson' in obj)
  ) {
    return 'item_transforms';
  }
  if (
    'id' in obj &&
    !('category' in obj) &&
    !('toolType' in obj) &&
    (
      'numericId' in obj ||
      'faces' in obj ||
      'shape' in obj ||
      'solid' in obj ||
      'opaque' in obj ||
      'collisionBox' in obj ||
      'selectionBox' in obj ||
      'breakTime' in obj ||
      'entityRender' in obj ||
      'convertWhenCoveredBySolid' in obj ||
      'lightLevel' in obj ||
      'fluid' in obj
    )
  ) {
    return 'block';
  }
  if ('maxHealth' in obj && ('spawnRules' in obj || 'chaseSpeed' in obj || 'hitbox' in obj)) {
    return 'entity';
  }
  if ('id' in obj && ('category' in obj || 'maxStack' in obj || 'toolType' in obj)) {
    return 'item';
  }
  return 'unknown';
}
