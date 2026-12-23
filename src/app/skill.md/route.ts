import { readFile } from 'fs/promises';
import path from 'path';
import { NextResponse } from 'next/server';

export async function GET() {
  try {
    const skillPath = path.join(process.cwd(), 'public', 'skill.md');
    const content = await readFile(skillPath, 'utf8');

    return new NextResponse(content, {
      headers: {
        'Content-Type': 'text/markdown; charset=utf-8',
        'Cache-Control': 'public, max-age=300',
      },
    });
  } catch (error) {
    return NextResponse.json(
      {
        success: false,
        error: error instanceof Error ? error.message : '读取 skill.md 失败',
      },
      { status: 500 }
    );
  }
}
