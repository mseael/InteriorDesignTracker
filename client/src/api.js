

export async function api(path, { method = 'GET', body, formData } = {}) {
  const options = { method, credentials: 'include', headers: {} };

  if (formData) {
    options.body = formData; // browser sets the multipart Content-Type itself
  } else if (body !== undefined) {
    options.headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(body);
  }

  const res = await fetch(`/api${path}`, options);
  const data = res.status === 204 ? null : await res.json().catch(() => null);

  if (!res.ok) {
    // Session expired while using the app: tell AuthContext so it sends you to /login
    if (res.status === 401 && !path.startsWith('/auth/')) {
      window.dispatchEvent(new Event('auth:expired'));
    }
    const errors = data?.errors || (data?.error ? [data.error] : [`Request failed (${res.status})`]);
    const error = new Error(errors.join(' '));
    error.status = res.status;
    error.errors = errors;
    throw error;
  }

  return data;
}
