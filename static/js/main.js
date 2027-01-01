/* Shared helpers for Spendly pages: API calls, CSRF tokens, money conversion. */
(function () {
    'use strict';

    var csrfToken = null;
    var csrfRequest = null;

    function fetchCsrf() {
        if (csrfToken) return Promise.resolve(csrfToken);
        if (!csrfRequest) {
            csrfRequest = fetch('/api/v1/auth/csrf', { credentials: 'same-origin', headers: { Accept: 'application/json' } })
                .then(function (resp) { return resp.json(); })
                .then(function (data) {
                    csrfToken = data.csrf_token;
                    csrfRequest = null;
                    return csrfToken;
                })
                .catch(function (err) {
                    csrfRequest = null;
                    throw err;
                });
        }
        return csrfRequest;
    }

    function request(method, path, body) {
        var mutating = method !== 'GET' && method !== 'HEAD';
        return (mutating ? fetchCsrf() : Promise.resolve(csrfToken)).then(function (token) {
            var headers = { Accept: 'application/json' };
            var options = { method: method, credentials: 'same-origin', headers: headers };
            if (body !== undefined && body !== null) {
                headers['Content-Type'] = 'application/json';
                options.body = JSON.stringify(body);
            }
            if (mutating && token) headers['X-CSRF-Token'] = token;
            return fetch(path, options);
        }).then(function (resp) {
            if (resp.status === 204) return null;
            return resp.json().catch(function () { return null; }).then(function (data) {
                if (!resp.ok) {
                    var message = (data && data.error && data.error.message) || 'Something went wrong. Try again.';
                    var err = new Error(message);
                    err.status = resp.status;
                    err.code = data && data.error && data.error.code;
                    if (resp.status === 401) window.location.href = '/login';
                    throw err;
                }
                if (data && data.csrf_token) csrfToken = data.csrf_token;
                return data;
            });
        });
    }

    function esc(value) {
        return String(value == null ? '' : value).replace(/[&<>"']/g, function (c) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
        });
    }

    function loginCard(title, text) {
        return '<div class="np-card np-empty" style="max-width:560px;margin:32px auto;text-align:center">' +
            '<span class="np-empty-icon"><i data-lucide="lock"></i></span>' +
            '<h3>' + esc(title) + '</h3>' +
            '<p>' + esc(text) + '</p>' +
            '<a class="btn-primary np-btn" href="/login"><i data-lucide="log-in"></i> Sign in</a>' +
            '</div>';
    }

    function refreshIcons() {
        if (window.lucide && typeof window.lucide.createIcons === 'function') window.lucide.createIcons();
    }

    window.Spendly = {
        get: function (path) { return request('GET', path); },
        post: function (path, body) { return request('POST', path, body); },
        put: function (path, body) { return request('PUT', path, body); },
        patch: function (path, body) { return request('PATCH', path, body); },
        del: function (path, body) { return request('DELETE', path, body); },
        esc: esc,
        loginCard: loginCard,
        refreshIcons: refreshIcons,
        rupeesToPaise: function (value) { return Math.round(Number(value) * 100); },
        paiseToRupees: function (paise) { return Math.round(Number(paise) || 0) / 100; }
    };
})();
