import fs from 'node:fs';
import path from 'node:path';
import { NextResponse } from 'next/server';

export async function GET() {
  const apkPath = path.join(process.cwd(), 'public', 'downloads', '263smartbooks.apk');
  try {
    const fileBuf = fs.readFileSync(apkPath);
    return new NextResponse(fileBuf, {
      status: 200,
      headers: {
        'Content-Type': 'application/vnd.android.package-archive',
        'Content-Disposition': 'attachment; filename="263smartbooks.apk"',
        'Content-Length': String(fileBuf.length),
        'Cache-Control': 'no-cache',
      },
    });
  } catch {
    return NextResponse.json(
      { error: 'Android APK package is not available right now.' },
      { status: 404 }
    );
  }
}
