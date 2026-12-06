const express = require('express');
const path = require('path');

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';
const ROOT_DIR = __dirname;

const BLOCKED_PATHS = new Set([
  '/server.js',
  '/package.json',
  '/package-lock.json',
  '/metadata.json',
]);

app.use((req, res, next) => {
  const normalized = req.path.toLowerCase();
  if (
    BLOCKED_PATHS.has(normalized) ||
    normalized === '/node_modules' ||
    normalized.startsWith('/node_modules/')
  ) {
    return res.status(404).send('Not found');
  }
  next();
});

app.use(
  '/Arena.io',
  express.static(path.join(ROOT_DIR, 'Cyber Arena 2D'), {
    extensions: ['html'],
  })
);

app.use(
  express.static(ROOT_DIR, {
    extensions: ['html'],
    setHeaders: (res, filePath) => {
      if (filePath.endsWith('.glb')) {
        res.setHeader('Content-Type', 'model/gltf-binary');
      } else if (filePath.endsWith('.md')) {
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      }
    },
  })
);

app.get('/', (req, res) => {
  res.sendFile(path.join(ROOT_DIR, 'index.html'));
});

app.listen(PORT, HOST, () => {
  console.log(`Web Arcade server running at http://${HOST}:${PORT}`);
});
