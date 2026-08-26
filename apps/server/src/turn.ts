import { createHmac } from 'node:crypto';
import type { IceConfigResponse } from '@gamep2p/protocol';

export interface TurnOptions {
  /** coturn `static-auth-secret`; when empty only STUN URLs are returned. */
  secret: string;
  /** Host (domain or IP) coturn listens on. */
  host: string;
  ttlSeconds?: number;
  /** Also advertise TURNS (TLS on 5349). */
  tls?: boolean;
}

/**
 * coturn `use-auth-secret` credentials: username = "<expiry-unix>:<label>",
 * password = base64(HMAC-SHA1(secret, username)). Valid until expiry.
 */
export function turnCredentials(secret: string, label: string, ttlSeconds: number, nowMs: number) {
  const expiry = Math.floor(nowMs / 1000) + ttlSeconds;
  const username = `${expiry}:${label}`;
  const credential = createHmac('sha1', secret).update(username).digest('base64');
  return { username, credential };
}

export function buildIceConfig(opts: TurnOptions, label: string, nowMs: number): IceConfigResponse {
  const ttlSeconds = opts.ttlSeconds ?? 3600;
  const iceServers: IceConfigResponse['iceServers'] = [{ urls: `stun:${opts.host}:3478` }];
  if (opts.secret) {
    const { username, credential } = turnCredentials(opts.secret, label, ttlSeconds, nowMs);
    const urls = [`turn:${opts.host}:3478?transport=udp`, `turn:${opts.host}:3478?transport=tcp`];
    if (opts.tls) urls.push(`turns:${opts.host}:5349?transport=tcp`);
    iceServers.push({ urls, username, credential });
  }
  return { iceServers, ttlSeconds };
}
