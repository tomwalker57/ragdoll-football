import { defineConfig } from 'vite';

// base './': the built game uses relative paths, so it runs from a sub-folder
// (GitHub Pages serves it at /ragdoll-football/) as well as from the root
export default defineConfig({
  base: './',
});
