/// <reference path="../agy-daddy-host/sdk/index.d.ts" />

// Shared global declarations for Agy-Daddy renderer bundles and isolated plugin scripts.
// Phase 2A/2B/2C will extend tsconfig.renderer.json `include` to cover renderer sources.

declare const __AGY_HOST_VERSION__: string;
declare const __AGY_HOST_CSS__: string;
declare const __AGY_LIGHTDOM_CSS__: string;
declare var __AGY_HOST_BUILTIN_LOCALES__: Record<string, Record<string, unknown>>;

declare var require: (<T = any>(id: string) => T) | undefined;
declare var __dirname: string | undefined;
declare var module: { exports: any } | undefined;

declare module 'fs' {
  const fs: any;
  export = fs;
}
declare module 'path' {
  const path: any;
  export = path;
}
declare module 'node:vm' {
  const vm: any;
  export = vm;
}
declare module 'node:fs' {
  const fs: any;
  export = fs;
}
declare module 'node:path' {
  const path: any;
  export = path;
}

interface AgyDaddyBootOptions {
  version?: string;
  plugins?: unknown[];
  settings?: Record<string, unknown>;
  [key: string]: unknown;
}

interface AgyDaddyHostRuntimeApi {
  version?: string;
  dispose?: () => void;
  disposePlugin?: (pluginId: string) => boolean;
  notifyPluginSettingsChanged?: (
    pluginId: string,
    values: Record<string, unknown>,
    changedKeys?: string[]
  ) => unknown;
  syncPluginStates?: (meta: unknown) => boolean;
  openSettings?: (payload?: unknown) => boolean;
  openSession?: (conversationId: string) => unknown;
  [key: string]: unknown;
}

declare var __AGY_DADDY_BOOT_OPTIONS__: AgyDaddyBootOptions | undefined;
declare var __AGYDaddyHost: AgyDaddyHostRuntimeApi | undefined;

declare var __AGY_FORMAT_UTILS__: Record<string, any> | undefined;
declare var __AGY_REDACTOR__: Record<string, any> | undefined;
declare var __AGYThemeEngine: Record<string, any> | undefined;
declare var __AGYMarketplaceSourcesUI: Record<string, any> | undefined;
declare var __AGYPluginPermissionsUI: {
  formatPermissionLabel?: (perm: string) => string;
  [key: string]: any;
} | undefined;
declare var __AGYNotificationsUI: Record<string, any> | undefined;
declare var __AGYExternalAgentsUI: Record<string, any> | undefined;
declare var __AGYSvgSanitizer: Record<string, any> | undefined;
