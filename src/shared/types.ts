import type { TTLS } from "./constants";

export type Ttl = (typeof TTLS)[number];
export interface Settings {
  base_domain: string;
  admin_subdomain: string;
  preview_prefix: string;
  default_ttl: Ttl;
  max_upload_mb: number;
}
export interface Site {
  slug: string;
  url: string;
  source: string;
  files: number;
  bytes: number;
  created_at: number;
  updated_at: number;
  expires_at: number | null;
  is_pinned: boolean;
  is_locked: boolean;
}
export interface Device {
  id: string;
  name: string;
  system: string;
  token_prefix: string;
  created_at: number;
  last_used_at: number | null;
}
export interface PairRequest {
  code: string;
  name: string;
  system: string;
  created_at: number;
  expires_at: number;
  approved_at: number | null;
}
