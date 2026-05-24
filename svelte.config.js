import adapter from '@sveltejs/adapter-static';

/** @type {import('@sveltejs/kit').Config} */
const config = {
	compilerOptions: {
		// Force runes mode for the project, except for libraries. Can be removed in svelte 6.
		runes: ({ filename }) => (filename.split(/[/\\]/).includes('node_modules') ? undefined : true)
	},
	kit: {
		adapter: adapter({
			// GitHub Pages serves 404.html for unmatched routes; pointing the
			// SvelteKit fallback at the same name means deep links still resolve
			// to our prerendered shell. Avoids the collision warning with the
			// prerendered index.html.
			fallback: '404.html'
		}),
		// Project-page deploy on GitHub Pages serves under /<repo>/. Local dev
		// uses no prefix; CI sets BASE_PATH=/Lovemsg.
		paths: {
			base: process.env.BASE_PATH ?? ''
		}
	}
};

export default config;
