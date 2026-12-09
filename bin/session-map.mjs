#!/usr/bin/env node
import { startServer } from '../src/server.mjs';

const VERSION = '0.2.0';

function help() {
  console.log(`
Claude 对话地图  v${VERSION}

用法:
  session-map [选项]

选项:
  --port <n>    指定端口（默认 8788，被占用时自动顺延）
  --no-open     启动服务但不自动打开浏览器
  --refresh     忽略缓存，重新扫描所有转录文件
  -h, --help    显示帮助
  -v, --version 显示版本

说明:
  数据只读自 ~/.claude/projects 和 ~/.claude.json。
  服务只监听 127.0.0.1，不对外暴露。
`);
}

let port = 8788;
let open = true;
let refresh = false;

const args = process.argv.slice(2);
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '-h' || a === '--help') {
    help();
    process.exit(0);
  } else if (a === '-v' || a === '--version') {
    console.log(VERSION);
    process.exit(0);
  } else if (a === '--port') {
    const n = Number(args[++i]);
    if (!Number.isInteger(n) || n < 1 || n > 65535) {
      console.error('端口无效：' + (args[i] ?? '(空)'));
      process.exit(1);
    }
    port = n;
  } else if (a === '--no-open') {
    open = false;
  } else if (a === '--refresh') {
    refresh = true;
  } else {
    console.error('未知参数：' + a);
    help();
    process.exit(1);
  }
}

try {
  const { url, reused } = await startServer({ port, noOpen: !open, refresh });
  console.log('');
  console.log('  Claude 对话地图  v' + VERSION);
  console.log('  ' + url);
  console.log(reused ? '  已有实例在运行' : '  按 Ctrl+C 停止');
  console.log('');
} catch (err) {
  console.error('启动失败：' + (err?.message || err));
  process.exit(1);
}
