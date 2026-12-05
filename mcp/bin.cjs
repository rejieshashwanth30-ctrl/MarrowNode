#!/usr/bin/env node
const Module = require('module');
const path = require('path');
const fs = require('fs');

const distDir = path.resolve(__dirname, '..', 'dist-mcp');
if (!fs.existsSync(path.join(distDir, 'mcp', 'server.js'))) {
  console.error(
    '[MarrowNode MCP stdio] Compiled server not found in dist-mcp/mcp/server.js. Run "npm run mcp:build" first.'
  );
  process.exit(1);
}

// Resolve Next.js "@/*" path aliases against compiled dist-mcp/
const origResolve = Module._resolveFilename;
Module._resolveFilename = function (request, parent, isMain, options) {
  if (request.startsWith('@/')) {
    const relativePart = request.slice(2);
    try {
      const distPath = path.join(distDir, relativePart);
      return origResolve.call(this, distPath, parent, isMain, options);
    } catch {
      const rootPath = path.resolve(__dirname, '..', relativePart);
      return origResolve.call(this, rootPath, parent, isMain, options);
    }
  }
  return origResolve.call(this, request, parent, isMain, options);
};

require(path.join(distDir, 'mcp', 'server.js'));
