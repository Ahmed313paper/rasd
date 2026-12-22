/**
 * GitHub-only distribution & release configuration for راصد — RASID.
 * No Vercel hosting is used — APKs are built and distributed strictly via
 * GitHub Actions & GitHub Releases.
 *
 * Set `VITE_GITHUB_REPO` in your local `.env` or GitHub Repository Variables
 * before cutting a release (format: "owner/repo").
 */
const DEFAULT_PLACEHOLDER_REPO = 'OWNER/rasid';
const DEFAULT_GITHUB_REPO = 'Ahmed313paper/rasd';

const envRepo =
  typeof import.meta !== 'undefined' &&
  typeof import.meta.env !== 'undefined' &&
  typeof import.meta.env.VITE_GITHUB_REPO === 'string' &&
  import.meta.env.VITE_GITHUB_REPO.trim().length > 0
    ? import.meta.env.VITE_GITHUB_REPO.trim().replace(/^\/+|\/+$/g, '')
    : DEFAULT_GITHUB_REPO;

export const GITHUB_REPO: string = envRepo;
export const IS_REPO_CONFIGURED: boolean =
  GITHUB_REPO !== DEFAULT_PLACEHOLDER_REPO && GITHUB_REPO.includes('/');

export const GITHUB_REPO_URL = `https://github.com/${GITHUB_REPO}`;
export const GITHUB_RELEASES_PAGE = `https://github.com/${GITHUB_REPO}/releases`;
export const GITHUB_LATEST_RELEASE_PAGE = `https://github.com/${GITHUB_REPO}/releases/latest`;
export const GITHUB_RELEASES_API = `https://api.github.com/repos/${GITHUB_REPO}/releases/latest`;
export const APP_VERSION = 'v1.0.0';
