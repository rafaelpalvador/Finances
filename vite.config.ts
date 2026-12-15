import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: 'vendor-react', test: /node_modules\/(react|react-dom)\// },
            { name: 'vendor-gemini', test: /node_modules\/@google\/genai\// },
            { name: 'vendor-dexie', test: /node_modules\/(dexie|dexie-react-hooks)\// },
            { name: 'vendor-qr', test: /node_modules\/jsqr\// },
            { name: 'vendor-icons', test: /node_modules\/lucide-react\// },
          ],
        },
      },
    },
  },
});
