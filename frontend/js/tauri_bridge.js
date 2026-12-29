// BetterBudget Tauri v2 IPC Bridge
// Routes all legacy /api/* requests to native Rust #[tauri::command] handlers
// and rewrites /api/images/* URLs to the in-process bbimg:// custom protocol.
(function () {
    const tauri = window.__TAURI__;
    if (!tauri || !tauri.core || !tauri.core.invoke) {
        return;
    }
    const invoke = tauri.core.invoke;

    function makeResponse(data, status = 200) {
        return {
            ok: status >= 200 && status < 300,
            status,
            async json() { return data; },
            async text() { return typeof data === 'string' ? data : JSON.stringify(data); }
        };
    }

    async function readFileBytes(file) {
        const buf = await file.arrayBuffer();
        return Array.from(new Uint8Array(buf));
    }

    async function routeApiToTauri(rawUrl, options = {}) {
        const method = (options.method || 'GET').toUpperCase();
        const parsed = new URL(rawUrl, 'http://tauri.localhost');
        const path = parsed.pathname;
        const params = parsed.searchParams;
        const headers = options.headers || {};

        const parseBodyJson = () => {
            if (!options.body) return {};
            if (typeof options.body === 'string') {
                try { return JSON.parse(options.body); } catch (_) { return {}; }
            }
            return options.body;
        };

        try {
            // --- AUTH ---
            if (path === '/api/auth/status') {
                return makeResponse(await invoke('auth_status'));
            }
            if (path === '/api/auth/validate') {
                return makeResponse(await invoke('auth_validate'));
            }
            if (path === '/api/auth/setup' && method === 'POST') {
                const body = parseBodyJson();
                return makeResponse(await invoke('auth_setup', { password: body.password || '' }));
            }
            if (path === '/api/auth/verify' && method === 'POST') {
                const body = parseBodyJson();
                try {
                    return makeResponse(await invoke('auth_verify', {
                        password: body.password || '',
                        totpCode: body.totp_code || null
                    }));
                } catch (err) {
                    const msg = String(err);
                    if (msg.includes('2fa_required')) return makeResponse({ detail: '2fa_required' }, 403);
                    if (msg.includes('Invalid 2FA')) return makeResponse({ detail: 'Invalid 2FA code.' }, 400);
                    return makeResponse({ detail: msg }, 401);
                }
            }
            if (path === '/api/auth/change_password' && method === 'POST') {
                const body = parseBodyJson();
                return makeResponse(await invoke('auth_change_password', {
                    currentPassword: body.current_password || '',
                    newPassword: body.new_password || '',
                    totpCode: body.totp_code || null
                }));
            }
            if (path === '/api/auth/sessions' && method === 'GET') {
                return makeResponse(await invoke('auth_sessions'));
            }
            if (path.startsWith('/api/auth/sessions/') && method === 'DELETE') {
                return makeResponse(await invoke('auth_logout'));
            }
            if (path === '/api/auth/2fa/status') {
                return makeResponse(await invoke('auth_2fa_status'));
            }
            if (path === '/api/auth/2fa/setup') {
                return makeResponse(await invoke('auth_2fa_setup'));
            }
            if (path === '/api/auth/2fa/enable' && method === 'POST') {
                const body = parseBodyJson();
                return makeResponse(await invoke('auth_2fa_enable', { totpCode: body.totp_code || '' }));
            }
            if (path === '/api/auth/2fa/disable' && method === 'POST') {
                const body = parseBodyJson();
                return makeResponse(await invoke('auth_2fa_disable', { totpCode: body.totp_code || '' }));
            }

            // --- PROFILES & CONFIG ---
            if (path === '/api/configs' && method === 'GET') {
                return makeResponse(await invoke('list_configs'));
            }
            if (path === '/api/configs/switch' && method === 'POST') {
                const body = parseBodyJson();
                return makeResponse(await invoke('switch_config', { profile: body.profile || '' }));
            }
            if (path === '/api/configs/create' && method === 'POST') {
                const body = parseBodyJson();
                return makeResponse(await invoke('create_config', { profile: body.profile || '' }));
            }
            if (path.startsWith('/api/configs/') && method === 'DELETE') {
                const profile = decodeURIComponent(path.slice('/api/configs/'.length));
                return makeResponse(await invoke('delete_config', { profile }));
            }
            if (path === '/api/config' && method === 'GET') {
                return makeResponse(await invoke('get_budget_config'));
            }
            if (path === '/api/calculate' && method === 'POST') {
                const body = parseBodyJson();
                return makeResponse(await invoke('calculate_budget_cmd', { payload: body }));
            }

            // --- IMAGES & CSV ---
            if (path === '/api/cleanup_images' && method === 'POST') {
                const body = parseBodyJson();
                return makeResponse(await invoke('cleanup_images', { imageUrls: body.imageUrls || [] }));
            }
            if (path === '/api/prune_orphaned_images' && method === 'POST') {
                return makeResponse(await invoke('prune_orphaned_images'));
            }
            if (path === '/api/parse_csv' && method === 'POST') {
                const file = options.body instanceof FormData ? options.body.get('file') : null;
                if (!file) return makeResponse({ status: 'error', message: 'Missing file' }, 400);
                const bytes = await readFileBytes(file);
                return makeResponse(await invoke('parse_csv_bytes', { bytes }));
            }
            const purImgMatch = path.match(/^\/api\/purchases\/([^/]+)\/images$/);
            if (purImgMatch) {
                const id = decodeURIComponent(purImgMatch[1]);
                if (method === 'POST' && options.body instanceof FormData) {
                    const files = [];
                    for (const f of options.body.getAll('files')) {
                        files.push({ name: f.name || 'img.png', bytes: await readFileBytes(f) });
                    }
                    return makeResponse(await invoke('upload_item_images', { prefix: `pur_${id}`, files }));
                }
                if (method === 'DELETE') {
                    return makeResponse(await invoke('delete_item_image', {
                        kind: 'purchase',
                        itemId: id,
                        imageUrl: params.get('image_url') || ''
                    }));
                }
            }
            const astImgMatch = path.match(/^\/api\/assets\/([^/]+)\/images$/);
            if (astImgMatch) {
                const id = decodeURIComponent(astImgMatch[1]);
                if (method === 'POST' && options.body instanceof FormData) {
                    const files = [];
                    for (const f of options.body.getAll('files')) {
                        files.push({ name: f.name || 'img.png', bytes: await readFileBytes(f) });
                    }
                    return makeResponse(await invoke('upload_item_images', { prefix: id, files }));
                }
                if (method === 'DELETE') {
                    return makeResponse(await invoke('delete_item_image', {
                        kind: 'asset',
                        itemId: id,
                        imageUrl: params.get('image_url') || ''
                    }));
                }
            }

            // --- RESTORE ---
            if (path === '/api/restore/local' && method === 'POST') {
                const file = options.body instanceof FormData ? options.body.get('file') : null;
                if (!file) return makeResponse({ status: 'error', message: 'Missing ZIP file' }, 400);
                const bytes = await readFileBytes(file);
                const totpCode = headers['X-TOTP-Code'] || headers['x-totp-code'] || null;
                return makeResponse(await invoke('restore_local_zip', { bytes, totpCode }));
            }

            // --- GOOGLE DRIVE & SYNC ---
            if (path === '/api/drive/status') {
                return makeResponse(await invoke('drive_status'));
            }
            if (path === '/api/drive/credentials' && method === 'POST') {
                const file = options.body instanceof FormData ? options.body.get('file') : null;
                if (!file) return makeResponse({ status: 'error', message: 'Missing credentials.json' }, 400);
                const bytes = await readFileBytes(file);
                return makeResponse(await invoke('drive_upload_credentials', { bytes }));
            }
            if (path === '/api/drive/auth') {
                await invoke('drive_connect');
                return makeResponse({ status: 'connected' });
            }
            if (path === '/api/drive/disconnect' && method === 'DELETE') {
                return makeResponse(await invoke('drive_disconnect'));
            }
            if (path === '/api/drive/backups') {
                return makeResponse(await invoke('drive_list_backups'));
            }
            if (path === '/api/drive/restore' && method === 'POST') {
                const body = parseBodyJson();
                return makeResponse(await invoke('drive_restore_backup', {
                    backupFolderId: body.backup_folder_id || '',
                    totpCode: body.totp_code || null
                }));
            }
            if (path === '/api/upload/status') {
                return makeResponse(await invoke('drive_sync_status'));
            }
            if (path === '/api/upload/cancel' && method === 'POST') {
                return makeResponse(await invoke('drive_sync_cancel'));
            }
            if (path.startsWith('/api/export/drive/') && method === 'POST') {
                return makeResponse(await invoke('drive_start_sync'));
            }

            return makeResponse({ detail: `Unhandled desktop route: ${method} ${path}` }, 404);
        } catch (err) {
            return makeResponse({ status: 'error', detail: String(err), message: String(err) }, 400);
        }
    }

    const nativeFetch = window.fetch.bind(window);
    window.fetch = function (input, options) {
        const url = typeof input === 'string' ? input : (input && input.url ? input.url : '');
        if (url.startsWith('/api/')) {
            return routeApiToTauri(url, options);
        }
        return nativeFetch(input, options);
    };

    // Rewrite legacy /api/images/<name> URLs to the in-process Tauri custom protocol
    function rewriteImageSrc(el) {
        if (!el || el.tagName !== 'IMG') return;
        const src = el.getAttribute('src') || '';
        if (src.startsWith('/api/images/')) {
            const filename = src.slice('/api/images/'.length);
            el.setAttribute('src', `http://bbimg.localhost/${filename}`);
        }
    }

    const observer = new MutationObserver((mutations) => {
        for (const m of mutations) {
            if (m.type === 'attributes' && m.attributeName === 'src') {
                rewriteImageSrc(m.target);
            } else if (m.type === 'childList') {
                for (const node of m.addedNodes) {
                    if (node.nodeType === 1) {
                        if (node.tagName === 'IMG') rewriteImageSrc(node);
                        else if (node.querySelectorAll) {
                            node.querySelectorAll('img[src^="/api/images/"]').forEach(rewriteImageSrc);
                        }
                    }
                }
            }
        }
    });

    function startImageObserver() {
        observer.observe(document.documentElement, {
            subtree: true,
            childList: true,
            attributes: true,
            attributeFilter: ['src']
        });
        document.querySelectorAll('img[src^="/api/images/"]').forEach(rewriteImageSrc);
    }

    if (document.readyState === 'loading') {
        window.addEventListener('DOMContentLoaded', startImageObserver);
    } else {
        startImageObserver();
    }

    // Listen to native Rust per-file sync-progress events (no polling)
    if (tauri.event && tauri.event.listen) {
        tauri.event.listen('sync-progress', (ev) => {
            if (typeof checkUploadStatus === 'function') {
                checkUploadStatus(ev && ev.payload ? ev.payload : null);
            }
        });
    }

    // Flush any pending debounced edits when closing the window
    window.addEventListener('beforeunload', () => {
        if (typeof syncTimeout !== 'undefined' && syncTimeout && typeof forceSync === 'function') {
            clearTimeout(syncTimeout);
            syncTimeout = null;
            forceSync();
        }
    });
})();
