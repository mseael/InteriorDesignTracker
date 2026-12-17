

export async function api(path, { method = 'GET', body, formData } = {}) {
  const options = { method, credentials: 'include', headers: {} };

  if (formData) {
    options.body = formData; 
  } else if (body !== undefined) {
    options.headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(body);
  }

  const res = await fetch(`/api${path}`, options);
  const data = res.status === 204 ? null : await res.json().catch(() => null);

  if (!res.ok) {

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
