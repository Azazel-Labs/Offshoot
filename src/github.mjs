// A small GitHub API client: REST and GraphQL over fetch, with retries for rate limits
// and transient server errors. No dependencies.

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const MAX_WAIT_MS = 15 * 60 * 1000;

export class GitHub {
  constructor({ token, apiUrl, graphqlUrl, log = () => {} }) {
    if (!token) throw new Error('A GitHub token is required.');
    this.token = token;
    this.apiUrl = (apiUrl || 'https://api.github.com').replace(/\/$/, '');
    this.graphqlUrl = graphqlUrl || `${this.apiUrl}/graphql`;
    this.log = log;
  }

  async #fetch(url, init = {}, attempt = 0) {
    let res;
    try {
      res = await fetch(url, {
        ...init,
        headers: {
          authorization: `bearer ${this.token}`,
          accept: 'application/vnd.github+json',
          'x-github-api-version': '2022-11-28',
          'user-agent': 'offshoot',
          ...init.headers,
        },
      });
    } catch (err) {
      // A dropped connection or a failed DNS lookup: try again a few times before giving up.
      if (attempt >= 3) throw new Error(`Could not reach ${new URL(url).host}: ${err.cause?.message ?? err.message}`);
      await sleep(1000 * 2 ** attempt);
      return this.#fetch(url, init, attempt + 1);
    }

    if ((res.status === 403 || res.status === 429) && attempt < 5) {
      const retryAfter = Number(res.headers.get('retry-after'));
      const remaining = res.headers.get('x-ratelimit-remaining');
      const reset = Number(res.headers.get('x-ratelimit-reset'));
      let wait = 0;
      if (retryAfter) wait = retryAfter * 1000;
      else if (remaining === '0' && reset) wait = reset * 1000 - Date.now() + 1000;
      if (wait > 0 && wait <= MAX_WAIT_MS) {
        this.log(`GitHub rate limit reached; waiting ${Math.ceil(wait / 1000)}s before retrying.`);
        await sleep(wait);
        return this.#fetch(url, init, attempt + 1);
      }
    }
    if (res.status >= 500 && attempt < 3) {
      await sleep(1000 * 2 ** attempt);
      return this.#fetch(url, init, attempt + 1);
    }
    return res;
  }

  async rest(path) {
    const res = await this.#fetch(`${this.apiUrl}${path}`);
    if (!res.ok) {
      const body = await res.text();
      const err = new Error(`GitHub API returned ${res.status} for ${path}: ${body.slice(0, 200)}`);
      err.status = res.status;
      throw err;
    }
    return res.json();
  }

  async graphql(query, variables = {}) {
    const res = await this.#fetch(this.graphqlUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ query, variables }),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok || !body || body.errors?.length) {
      const detail = body?.errors?.map((e) => e.message).join('; ') || `HTTP ${res.status}`;
      throw new Error(`GitHub GraphQL query failed: ${detail}`);
    }
    return body.data;
  }
}
