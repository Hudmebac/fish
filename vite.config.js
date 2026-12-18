import { defineConfig } from 'vite';

// Relative asset paths, so the built site works at the domain root and also
// under a subpath such as https://<name>.github.io/fish/.
export default defineConfig({
  base: './',
});
