import fs from 'node:fs';
import path from 'node:path';
import { NextRequest, NextResponse } from 'next/server';

function resolveSafeOrigin(req: NextRequest): string {
  const host = req.headers.get('x-forwarded-host') || req.headers.get('host') || '';
  const proto = req.headers.get('x-forwarded-proto') || 'https';
  const candidate = host ? `${proto}://${host}` : req.nextUrl.origin;
  if (/^https?:\/\/[a-zA-Z0-9.-]+(:\d+)?$/.test(candidate)) {
    return candidate;
  }
  return 'https://www.263smartbooks.co.zw';
}

function getAppleTouchIconBase64(): string {
  try {
    const buf = fs.readFileSync(path.join(process.cwd(), 'public', 'icons', 'apple-touch-icon.png'));
    return buf.toString('base64');
  } catch {
    return '';
  }
}

function wrapBase64(b64: string, indent = '      '): string {
  if (!b64) return '';
  return (b64.match(/.{1,76}/g) ?? []).map((line) => `${indent}${line}`).join('\n');
}

export async function GET(req: NextRequest) {
  const origin = resolveSafeOrigin(req);
  const appUrl = `${origin}/`;
  const iconB64 = getAppleTouchIconBase64();

  const plist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>PayloadContent</key>
  <array>
    <dict>
      <key>FullScreen</key>
      <true/>
      <key>Icon</key>
      <data>
${wrapBase64(iconB64)}
      </data>
      <key>IgnoreManifestScope</key>
      <false/>
      <key>IsRemovable</key>
      <true/>
      <key>Label</key>
      <string>263smartbooks</string>
      <key>PayloadDescription</key>
      <string>Installs 263smartbooks app shortcut on Home Screen</string>
      <key>PayloadDisplayName</key>
      <string>263smartbooks App</string>
      <key>PayloadIdentifier</key>
      <string>zw.co.smartbooks263.webclip</string>
      <key>PayloadType</key>
      <string>com.apple.webClip.managed</string>
      <key>PayloadUUID</key>
      <string>263A7B1C-4D2E-48F1-9A63-263SMARTBOOK</string>
      <key>PayloadVersion</key>
      <integer>1</integer>
      <key>Precomposed</key>
      <true/>
      <key>URL</key>
      <string>${appUrl}</string>
    </dict>
  </array>
  <key>PayloadDescription</key>
  <string>Install 263smartbooks on iPhone &amp; iPad</string>
  <key>PayloadDisplayName</key>
  <string>263smartbooks</string>
  <key>PayloadIdentifier</key>
  <string>zw.co.smartbooks263.profile</string>
  <key>PayloadOrganization</key>
  <string>263 Smartbooks</string>
  <key>PayloadRemovalDisallowed</key>
  <false/>
  <key>PayloadType</key>
  <string>Configuration</string>
  <key>PayloadUUID</key>
  <string>263F9E4A-8C12-4A01-B7C2-263PROFILE01</string>
  <key>PayloadVersion</key>
  <integer>1</integer>
</dict>
</plist>
`;

  return new NextResponse(plist, {
    status: 200,
    headers: {
      'Content-Type': 'application/x-apple-aspen-config; charset=utf-8',
      'Content-Disposition': 'attachment; filename="263smartbooks.mobileconfig"',
      'Cache-Control': 'no-store',
    },
  });
}
