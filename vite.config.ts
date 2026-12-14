import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: 'rapier', test: /node_modules\/(@dimforge|@react-three\/rapier)/ },
            { name: 'three', test: /node_modules\/(three|@react-three\/fiber|@react-three\/drei|three-stdlib)/ },
            { name: 'ui', test: /node_modules\/(@number-flow|clsx)/ },
          ],
        },
      },
    },
  },
});
