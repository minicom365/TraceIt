import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig, loadEnv } from 'vite';

// Load environment variables
const env = loadEnv('all', process.cwd(), '');

export default defineConfig({
	plugins: [sveltekit()],
	server: {
		host: true,
		allowedHosts: [env.VITE_ALLOWED_HOST || 'localhost']
	}
});
