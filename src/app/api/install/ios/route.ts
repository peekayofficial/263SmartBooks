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

const EMBEDDED_APPLE_TOUCH_ICON_B64 =
  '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';

function getAppleTouchIconBase64(): string {
  try {
    const iconPath = path.join(
      /*turbopackIgnore: true*/ process.cwd(),
      'public',
      'icons',
      'apple-touch-icon.png'
    );
    const buf = fs.readFileSync(iconPath);
    if (buf.length > 0) return buf.toString('base64');
  } catch {
    // Fallback to bundled PNG icon when public/ is omitted from serverless lambda
  }
  return EMBEDDED_APPLE_TOUCH_ICON_B64;
}

function wrapBase64(b64: string, indent = '      '): string {
  if (!b64) return '';
  return (b64.match(/.{1,76}/g) ?? []).map((line) => `${indent}${line}`).join('\n');
}

export async function GET(req: NextRequest) {
  const origin = resolveSafeOrigin(req);
  const appUrl = `${origin}/`;
  const iconB64 = getAppleTouchIconBase64();

  const iconEntry = iconB64
    ? `      <key>Icon</key>
      <data>
${wrapBase64(iconB64)}
      </data>`
    : '';

  // Strictly RFC-4122 valid uppercase hexadecimal UUIDs required by Apple iOS/iPadOS profile parser
  const plist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>PayloadContent</key>
  <array>
    <dict>
      <key>FullScreen</key>
      <true/>
${iconEntry ? `${iconEntry}\n` : ''}      <key>IsRemovable</key>
      <true/>
      <key>Label</key>
      <string>263smartbooks</string>
      <key>PayloadDescription</key>
      <string>Adds 263smartbooks to your Home Screen</string>
      <key>PayloadDisplayName</key>
      <string>263smartbooks</string>
      <key>PayloadIdentifier</key>
      <string>zw.co.smartbooks263.webclip.app</string>
      <key>PayloadType</key>
      <string>com.apple.webClip.managed</string>
      <key>PayloadUUID</key>
      <string>D2630002-4D2E-48F1-9A63-000000263002</string>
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
  <string>D2630001-8C12-4A01-97C2-000000263001</string>
  <key>PayloadVersion</key>
  <integer>1</integer>
</dict>
</plist>
`;

  return new NextResponse(plist, {
    status: 200,
    headers: {
      'Content-Type': 'application/x-apple-aspen-config',
      'Content-Disposition': 'inline; filename="263smartbooks.mobileconfig"',
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store',
    },
  });
}
