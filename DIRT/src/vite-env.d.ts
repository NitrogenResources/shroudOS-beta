/// <reference types="vite/client" />

declare module '*.mjs' {
  export function createApiMiddleware(
    rootOrGetter: string | (() => string),
    opts?: {
      setRootDir?: (nextRoot: string) => string;
      browseNativeFolder?: () => Promise<string | null>;
      getRecentRoots?: () => string[];
      recentRoots?: string[];
    }
  ): (req: unknown, res: unknown, next: () => void) => void;
}
