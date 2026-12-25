
const $ = selector => document.querySelector(selector);

let currentUser = null;
let authMode = 'login';
let currentPage = 1;
let currentProfileId = null;
let searchTimer = null;
const openedComments = new Set();

const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;',
    '"': '&quot;', "'": '&#039;'
})[char]);

function toast(message) {
    const element = $('#toast');
    element.textContent = message;
    element.classList.add('show');
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => element.classList.remove('show'), 2800);
}

async function api(path, options = {}) {
    const response = await fetch('/api' + path, {
        credentials: 'same-origin',
        ...options,
        headers: {
            ...(options.body ? { 'Content-Type': 'application/json' } : {}),
            ...options.headers
        }
    });

    const result = await response.json().catch(() => ({}));

    if (!response.ok) {
        throw new Error(result.error?.message || 'Произошла ошибка');
    }

    return result;
}

function request(method, body) {
    return { method, ...(body ? { body: JSON.stringify(body) } : {}) };
}

function showAuth() {
    $('#auth-screen').classList.remove('hidden');
    $('#app-screen').classList.add('hidden');
}

function showApp() {
    $('#auth-screen').classList.add('hidden');
    $('#app-screen').classList.remove('hidden');

    const name = currentUser.display_name || currentUser.username;

    $('#header-user').textContent = name;
    $('#sidebar-name').textContent = name;
    $('#sidebar-username').textContent = '@' + currentUser.username;
    $('#header-avatar').textContent = name[0].toUpperCase();
    $('#sidebar-avatar').textContent = name[0].toUpperCase();
    $('#composer-avatar').textContent = name[0].toUpperCase();

    $('#admin-link').hidden = true;

    navigate('feed');
}

function setAuthMode(mode) {
    authMode = mode;
    const register = mode === 'register';

    $('#auth-title').innerHTML = register
        ? 'Давай знакомиться.<br>Добро пожаловать!'
        : 'Твои мысли.<br>Твоё пространство.';

    $('#auth-submit').textContent = register ? 'Создать аккаунт' : 'Войти';
    $('#auth-switch-text').textContent = register ? 'Уже с нами?' : 'Впервые здесь?';
    $('#auth-toggle').textContent = register ? 'Войти' : 'Создать аккаунт';

    $('#name-field').classList.toggle('hidden', !register);
    $('#username-field').classList.toggle('hidden', !register);
    $('#auth-password').autocomplete = register ? 'new-password' : 'current-password';
}

$('#auth-toggle').addEventListener('click', () => {
    setAuthMode(authMode === 'login' ? 'register' : 'login');
});

$('#auth-form').addEventListener('submit', async event => {
    event.preventDefault();

    const body = {
        email: $('#auth-email').value.trim(),
        password: $('#auth-password').value
    };

    if (authMode === 'register') {
        body.display_name = $('#auth-name').value.trim();
        body.username = $('#auth-username').value.trim();
    }

    try {
        const result = await api('/auth/' + authMode, request('POST', body));
        currentUser = result.data;
        $('#auth-form').reset();
        showApp();
        toast(authMode === 'register' ? 'Добро пожаловать в PLUSH!' : 'С возвращением!');
    } catch (error) {
        toast(error.message);
    }
});

async function loadFeed(reset = false) {
    if (reset) {
        currentPage = 1;
        $('#feed').innerHTML = '';
    }

    const q = $('#feed-search').value.trim();

    try {
        const result = await api(`/posts?page=${currentPage}&q=${encodeURIComponent(q)}`);

        if (result.data.length === 0 && currentPage === 1) {
            $('#feed').innerHTML = `
                <div class="empty-state">
                    <strong>Пока здесь тихо ☁</strong>
                    Будь первым, кто поделится своей мыслью!
                </div>`;
        } else {
            $('#feed').insertAdjacentHTML('beforeend', result.data.map(renderPost).join(''));
        }

        $('#load-more').classList.toggle(
            'hidden',
            currentPage * result.meta.perPage >= result.meta.total
        );
    } catch (error) {
        toast(error.message);
    }
}

function renderPost(post) {
    const own = post.user_id === currentUser.id;
    const name = post.display_name || post.username;
    const liked = Number(post.liked) === 1;

    return `
    <article class="post-card" id="post-${post.id}">
        <div class="post-header">
            <button class="avatar" data-action="profile" data-id="${post.user_id}">
                ${escapeHtml(name[0]?.toUpperCase() || 'P')}
            </button>
            <div class="post-author">
                <strong>${escapeHtml(name)}</strong>
                <small>@${escapeHtml(post.username)} · ${escapeHtml(post.created_at)}</small>
            </div>
            ${own || currentUser.role === 'admin' ? `
                <div class="post-owner-actions">
                    ${own ? `<button class="action-button" data-action="edit-post" data-id="${post.id}">Изменить</button>` : ''}
                    <button class="action-button" data-action="delete-post" data-id="${post.id}">Удалить</button>
                </div>` : ''}
        </div>
        <div class="post-content">${escapeHtml(post.content)}</div>
        <div class="post-actions">
            <button class="action-button ${liked ? 'liked' : ''}"
                data-action="like" data-id="${post.id}">
                ${liked ? '♥' : '♡'} ${post.likes_count}
            </button>
            <button class="action-button" data-action="comments" data-id="${post.id}">
                ♧ ${post.comments_count} комментариев
            </button>
            <button class="action-button" data-action="profile" data-id="${post.user_id}">
                Профиль автора
            </button>
        </div>
        <div class="comments ${openedComments.has(post.id) ? '' : 'hidden'}" id="comments-${post.id}">
            <div class="comments-list">Загрузка...</div>
            <form class="comment-form" data-post-id="${post.id}">
                <input name="content" maxlength="300" required placeholder="Написать комментарий...">
                <button type="submit">Отправить</button>
            </form>
        </div>
    </article>`;
}

$('#post-content').addEventListener('input', () => {
    $('#post-counter').textContent = $('#post-content').value.length + ' / 500';
});

$('#post-form').addEventListener('submit', async event => {
    event.preventDefault();
    const content = $('#post-content').value.trim();

    if (!content) return toast('Напиши что-нибудь перед публикацией');

    try {
        await api('/posts', request('POST', { content }));
        $('#post-content').value = '';
        $('#post-counter').textContent = '0 / 500';
        await loadFeed(true);
        toast('Публикация добавлена!');
    } catch (error) {
        toast(error.message);
    }
});

$('#load-more').addEventListener('click', () => {
    currentPage++;
    loadFeed();
});

$('#feed-search').addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => loadFeed(true), 350);
});

async function loadComments(postId) {
    const container = $(`#comments-${postId} .comments-list`);

    try {
        const result = await api(`/posts/${postId}/comments`);

        container.innerHTML = result.data.length
            ? result.data.map(comment => `
                <div class="comment">
                    <div class="avatar avatar-small">${escapeHtml((comment.display_name || comment.username)[0].toUpperCase())}</div>
                    <div>
                        <strong>${escapeHtml(comment.display_name || comment.username)}</strong>
                        <small class="muted">@${escapeHtml(comment.username)}</small>
                        <p>${escapeHtml(comment.content)}</p>
                        ${comment.user_id === currentUser.id || currentUser.role === 'admin'
                            ? `<button class="action-button" data-action="delete-comment" data-id="${comment.id}">Удалить</button>`
                            : ''}
                    </div>
                </div>`).join('')
            : '<p class="muted">Комментариев пока нет. Будь первым!</p>';
    } catch (error) {
        container.textContent = error.message;
    }
}

async function showProfile(id) {
    try {
        const result = await api('/users/' + id);
        const profile = result.data;
        currentProfileId = id;

        $('#profile-content').innerHTML = `
            <div class="profile-card">
                <div class="profile-top">
                    <div class="avatar">${escapeHtml((profile.display_name || profile.username)[0].toUpperCase())}</div>
                    <div>
                        <h2>${escapeHtml(profile.display_name || profile.username)}</h2>
                        <p>@${escapeHtml(profile.username)}</p>
                    </div>
                </div>

                <p class="profile-bio">${escapeHtml(profile.bio || 'Пока ничего не рассказано о себе.')}</p>

                <div class="profile-stats">
                    <span><strong>${profile.posts_count}</strong> публикаций</span>
                    <button class="stat-button" data-action="show-follow-list"
                        data-id="${profile.id}" data-type="followers">
                        <strong>${profile.followers}</strong> подписчиков
                    </button>
                    <button class="stat-button" data-action="show-follow-list"
                        data-id="${profile.id}" data-type="following">
                        <strong>${profile.following}</strong> подписок
                    </button>
                </div>

                ${profile.id !== currentUser.id ? `
                    <div class="profile-actions">
                        <button class="btn btn-primary" data-action="follow" data-id="${profile.id}">
                            ${profile.is_following ? 'Отписаться' : 'Подписаться'}
                        </button>
                    </div>` : `
                    <div class="profile-actions">
                        <button class="btn btn-outline" data-action="edit-profile">Редактировать профиль</button>
                    </div>`}
            </div>

            <div id="follow-list-container"></div>

            <h2 class="section-title">Публикации</h2>
            <div id="profile-posts" class="feed"></div>`;

        const posts = await api('/posts?page=1&q=');
        const ownPosts = posts.data.filter(post => post.user_id === profile.id);

        $('#profile-posts').innerHTML = ownPosts.length
            ? ownPosts.map(renderPost).join('')
            : '<div class="empty-state">Публикаций пока нет.</div>';

        navigate('profile');
    } catch (error) {
        toast(error.message);
    }
}

async function showFollowList(id, type) {
    const container = $('#follow-list-container');

    try {
        container.innerHTML = '<div class="empty-state">Загружаем список...</div>';

        const result = await api(`/users/${id}/${type}`);

        const title = type === 'followers' ? 'Подписчики' : 'Подписки';

        container.innerHTML = `
            <div class="follow-list">
                <h3>${title}</h3>
                ${result.data.length ? result.data.map(person => `
                    <button class="person-card follow-person"
                        data-action="profile" data-id="${person.id}">
                        <span class="avatar">
                            ${escapeHtml((person.display_name || person.username)[0].toUpperCase())}
                        </span>
                        <span class="person-info">
                            <strong>${escapeHtml(person.display_name || person.username)}</strong>
                            <small>@${escapeHtml(person.username)}</small>
                        </span>
                        <span class="follow-arrow">→</span>
                    </button>
                `).join('') : `
                    <div class="empty-state">
                        ${type === 'followers'
                            ? 'Пока нет подписчиков.'
                            : 'Пользователь пока ни на кого не подписан.'}
                    </div>
                `}
            </div>`;
    } catch (error) {
        container.innerHTML = '';
        toast(error.message);
    }
}

async function loadPeople(query) {
    if (!query.trim()) {
        $('#people-results').innerHTML = '<div class="empty-state">Введи имя или логин для поиска.</div>';
        return;
    }

    try {
        const result = await api('/users?q=' + encodeURIComponent(query));

        $('#people-results').innerHTML = result.data.length
            ? result.data.map(person => `
                <div class="person-card">
                    <div class="avatar">${escapeHtml((person.display_name || person.username)[0].toUpperCase())}</div>
                    <div class="person-info">
                        <strong>${escapeHtml(person.display_name || person.username)}</strong>
                        <small>@${escapeHtml(person.username)}</small>
                    </div>
                    <button class="btn btn-outline" data-action="profile" data-id="${person.id}">Открыть</button>
                </div>`).join('')
            : '<div class="empty-state">Никого не нашли.</div>';
    } catch (error) {
        toast(error.message);
    }
}

$('#people-search').addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => loadPeople($('#people-search').value), 300);
});

async function loadAdmin() {
    try {
        const result = await api('/admin/users');

        $('#admin-content').innerHTML = `
            <div class="admin-card">
                <h3>Пользователи (${result.data.length})</h3>
                ${result.data.map(person => `
                    <div class="admin-row">
                        <div>
                            <strong>${escapeHtml(person.display_name || person.username)}</strong>
                            <small>@${escapeHtml(person.username)} · ${escapeHtml(person.email)} · ${escapeHtml(person.role)}</small>
                        </div>
                        ${person.id !== currentUser.id ? `
                            <button class="danger-button" data-action="admin-delete" data-id="${person.id}">
                                Удалить
                            </button>` : '<small>Вы</small>'}
                    </div>`).join('')}
            </div>`;
    } catch (error) {
        toast(error.message);
    }
}

function navigate(view) {
    ['feed', 'profile', 'search', 'admin'].forEach(name => {
        $(`#${name}-view`).classList.toggle('hidden', name !== view);
    });

    document.querySelectorAll('.nav-link[data-action]').forEach(button => {
        button.classList.toggle('active', button.dataset.action === view);
    });

    if (view === 'feed') loadFeed(true);
    if (view === 'search') $('#people-results').innerHTML = '';
    if (view === 'admin') loadAdmin();

    window.scrollTo({ top: 0, behavior: 'smooth' });
}

function focusComposer() {
    navigate('feed');
    setTimeout(() => {
        $('#post-content').focus();
        $('#post-content').scrollIntoView({
            behavior: 'smooth',
            block: 'center'
        });
    }, 100);
}

document.addEventListener('click', async event => {
    const button = event.target.closest('[data-action]');
    if (!button) return;

    const { action, id } = button.dataset;

    try {
        if (action === 'home') navigate('feed');
        if (action === 'search') navigate('search');
        if (action === 'admin') navigate('admin');

        if (action === 'my-profile') showProfile(currentUser.id);
        if (action === 'profile') showProfile(Number(id));

        if (action === 'create-post') focusComposer();

        if (action === 'show-follow-list') {
            await showFollowList(Number(id), button.dataset.type);
        }

        if (action === 'logout') {
            await api('/auth/logout', request('POST'));
            currentUser = null;
            showAuth();
            toast('Ты вышел из аккаунта');
        }

        if (action === 'like') {
            await api(`/posts/${id}/like`, request('POST'));
            await loadFeed(true);
        }

        if (action === 'delete-post') {
            if (!confirm('Удалить эту публикацию?')) return;
            await api('/posts/' + id, request('DELETE'));
            toast('Публикация удалена');

            if (currentProfileId) showProfile(currentProfileId);
            else loadFeed(true);
        }

        if (action === 'edit-post') {
            const post = button.closest('.post-card').querySelector('.post-content');
            const content = prompt('Измени публикацию:', post.textContent);
            if (content === null) return;

            await api('/posts/' + id, request('PUT', { content }));
            toast('Публикация обновлена');
            loadFeed(true);
        }

        if (action === 'comments') {
            if (openedComments.has(Number(id))) {
                openedComments.delete(Number(id));
            } else {
                openedComments.add(Number(id));
            }

            const section = $(`#comments-${id}`);
            section.classList.toggle('hidden', !openedComments.has(Number(id)));

            if (openedComments.has(Number(id))) loadComments(id);
        }

        if (action === 'delete-comment') {
            if (!confirm('Удалить комментарий?')) return;

            await api('/comments/' + id, request('DELETE'));
            toast('Комментарий удалён');

            const postId = button.closest('.post-card').id.replace('post-', '');
            loadComments(postId);
            loadFeed(true);
        }

        if (action === 'follow') {
            const profile = await api('/users/' + id);

            await api(
                `/users/${id}/follow`,
                request(profile.data.is_following ? 'DELETE' : 'POST')
            );

            await showProfile(Number(id));
            toast(profile.data.is_following ? 'Вы отписались' : 'Вы подписались!');
        }

        if (action === 'edit-profile') {
            const name = prompt('Твоё отображаемое имя:', currentUser.display_name || '');
            if (name === null) return;

            const bio = prompt('Расскажи немного о себе:', currentUser.bio || '');
            if (bio === null) return;

            const result = await api('/users/me', request('PUT', {
                display_name: name,
                bio
            }));

            currentUser = { ...currentUser, ...result.data };
            showApp();
            toast('Профиль обновлён');
        }

        if (action === 'admin-delete') {
            if (!confirm('Удалить этого пользователя и его данные?')) return;

            await api('/admin/users/' + id, request('DELETE'));
            toast('Пользователь удалён');
            loadAdmin();
        }
    } catch (error) {
        toast(error.message);
    }
});

document.addEventListener('submit', async event => {
    const form = event.target.closest('.comment-form');
    if (!form) return;

    event.preventDefault();

    const postId = form.dataset.postId;
    const content = new FormData(form).get('content').trim();

    if (!content) return;

    try {
        await api(`/posts/${postId}/comments`, request('POST', { content }));
        form.reset();
        await loadComments(postId);
        await loadFeed(true);
        toast('Комментарий добавлен');
    } catch (error) {
        toast(error.message);
    }
});

// Делаем карточки переходами
$('#sidebar-avatar').closest('.sidebar-user').dataset.action = 'my-profile';
$('#sidebar-avatar').closest('.sidebar-user').style.cursor = 'pointer';

document.querySelector('.welcome-card').dataset.action = 'create-post';
document.querySelector('.welcome-card').style.cursor = 'pointer';

async function init() {
    setAuthMode('login');

    try {
        const result = await api('/auth/me');
        currentUser = result.data;
        showApp();
    } catch {
        showAuth();
    }
}

init();
