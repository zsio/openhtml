import type { D1Database, R2Bucket } from "@cloudflare/workers-types";
import type { Context } from "hono";
import type { Settings } from "../shared/types";
import type { StorageAdapter } from "./storage/adapter";

export interface Env {
  BUCKET: R2Bucket;
  DB: D1Database;
  ASSETS: { fetch(request: Request): Promise<Response> };
  ADMIN_TOKEN: string;
}
export type Principal = { kind: "admin" } | { kind: "device"; id: string; name: string };
export type AppEnv = {
  Bindings: Env;
  Variables: {
    scanner?: import("./archive/scanner").Scanner;
    settings: Settings;
    storage: StorageAdapter;
    principal: Principal;
    url: URL;
  };
};
export type AppContext = Context<AppEnv>;
