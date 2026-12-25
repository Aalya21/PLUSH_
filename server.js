import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { randomBytes, createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { openDb, hashPassword, verifyPassword } from './db.js';
import {
    ApiError, invalid, credentials, postFields,
    commentFields, profileFields, usernameField
} from './validation.js';

const digest = value => createHash('sha256').update(value).digest('hex');

const fail = (status, code, message) => {
    throw new ApiError(status, code, message);
};

const missing = () => fail(404, 'NOT_FOUND', 'Запись не найдена');

async function readJson(req) {
    let raw = '';

    for await (const chunk of req) {
        raw += chunk;
        if (raw.length > 16000) fail(413, 'TOO_LARGE', 'Слишком большой запрос');
    }

    try {
        const body = JSON.parse(raw);
        if (!body || typeof body !== 'object' || Array.isArray(body)) throw Error();
        return body;
    } catch {
        invalid('Некорректный JSON');
    }
}

export function createApp({
    dbPath = ':memory:',
    adminEmail,
    adminPassword,
    secure = false
} = {}) {
    const db = openDb(dbPath);

    if (adminEmail && adminPassword) {
        const { email, password } = credentials({
            email: adminEmail,
            password: adminPassword
        });

        if (!db.prepare('SELECT id FROM users WHERE email=?').get(email)) {
            const username = 'admin';
            db.prepare(`
                INSERT INTO users(email, password_hash, role, username, display_name)
                VALUES (?, ?, 'admin', ?, 'Администратор')
            `).run(email, hashPassword(password), username);
        }
    }

    const cookie = (res, token, age) => {
        res.setHeader(
            'Set-Cookie',
            `sid=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${age}${secure ? '; Secure' : ''}`
        );
    };

    const server = createServer(async (req, res) => {
        const send = (status, data) => {
            res.writeHead(status, {
                'Content-Type': 'application/json; charset=utf-8',
                'Cache-Control': 'no-store'
            });
            res.end(JSON.stringify(data));
        };

        try {
            const url = new URL(req.url, 'http://localhost');
            const path = url.pathname;
            const method = req.method;

            if (!path.startsWith('/api/')) {
                const files = {
                    '/': ['index.html', 'text/html'],
                    '/style.css': ['style.css', 'text/css'],
                    '/app.js': ['app.js', 'text/javascript']
                };

                const file = files[path];

                if (!file || method !== 'GET') return missing();

                const bytes = await readFile(
                    new URL('./public/' + file[0], import.meta.url)
                );

                res.writeHead(200, {
                    'Content-Type': file[1] + '; charset=utf-8'
                });

                return res.end(bytes);
            }

            const token = (req.headers.cookie || '')
                .match(/(?:^|;\s*)sid=([a-f0-9]{64})(?:;|$)/)?.[1];

            const user = token && db.prepare(`
                SELECT u.id, u.email, u.role, u.username,
                       u.display_name, u.bio
                FROM sessions s
                JOIN users u ON u.id = s.user_id
                WHERE s.token_hash = ? AND s.expires > ?
            `).get(digest(token), Date.now());

            // Регистрация и вход
            if (method === 'POST' &&
                ['/api/auth/register', '/api/auth/login'].includes(path)) {

                const body = await readJson(req);
                const { email, password } = credentials(body);

                let row = db.prepare('SELECT * FROM users WHERE email=?').get(email);

                if (path.endsWith('register')) {
                    if (row) fail(409, 'CONFLICT', 'Email уже зарегистрирован');

                    const username = usernameField(body.username);

                    if (db.prepare('SELECT id FROM users WHERE username=?').get(username)) {
                        fail(409, 'CONFLICT', 'Этот логин уже занят');
                    }

                    const displayName = typeof body.display_name === 'string'
                        ? body.display_name.trim().slice(0, 40)
                        : username;

                    const id = Number(db.prepare(`
                        INSERT INTO users(email, password_hash, username, display_name)
                        VALUES (?, ?, ?, ?)
                    `).run(email, hashPassword(password), username, displayName).lastInsertRowid);

                    row = db.prepare('SELECT * FROM users WHERE id=?').get(id);
                } else if (!row || !verifyPassword(password, row.password_hash)) {
                    fail(401, 'UNAUTHORIZED', 'Неверный email или пароль');
                }

                const fresh = randomBytes(32).toString('hex');

                db.prepare('INSERT INTO sessions VALUES (?, ?, ?)').run(
                    digest(fresh), row.id, Date.now() + 86400000
                );

                cookie(res, fresh, 86400);

                return send(path.endsWith('register') ? 201 : 200, {
                    data: {
                        id: row.id,
                        email: row.email,
                        role: row.role,
                        username: row.username,
                        display_name: row.display_name
                    }
                });
            }

            if (!user) fail(401, 'UNAUTHORIZED', 'Войдите в аккаунт');

            const admin = user.role === 'admin';

            const requireAdmin = () => {
                if (!admin) fail(403, 'FORBIDDEN', 'Требуются права администратора');
            };

            // Текущий пользователь
            if (path === '/api/auth/me' && method === 'GET') {
                return send(200, { data: user });
            }

            // Выход
            if (path === '/api/auth/logout' && method === 'POST') {
                db.prepare('DELETE FROM sessions WHERE token_hash=?').run(digest(token));
                cookie(res, '', 0);
                return send(200, { data: true });
            }

            // Редактирование профиля
            if (path === '/api/users/me' && method === 'PUT') {
                const body = await readJson(req);
                const fields = profileFields(body);

                db.prepare(`
                    UPDATE users SET display_name=?, bio=? WHERE id=?
                `).run(fields.displayName, fields.bio, user.id);

                return send(200, {
                    data: db.prepare(`
                        SELECT id, username, display_name, bio, role
                        FROM users WHERE id=?
                    `).get(user.id)
                });
            }

            // Поиск пользователей
            if (path === '/api/users' && method === 'GET') {
                const q = (url.searchParams.get('q') || '').trim();
                const users = db.prepare(`
                    SELECT id, username, display_name, bio
                    FROM users
                    WHERE username LIKE ? OR display_name LIKE ?
                    ORDER BY username LIMIT 20
                `).all('%' + q + '%', '%' + q + '%');

                return send(200, { data: users });
            }

            // Профиль пользователя
            const profile = path.match(/^\/api\/users\/(\d+)$/);

            if (profile && method === 'GET') {
                const id = Number(profile[1]);

                const target = db.prepare(`
                    SELECT id, username, display_name, bio, role
                    FROM users WHERE id=?
                `).get(id);

                if (!target) missing();

                target.posts_count = db.prepare(
                    'SELECT count(*) n FROM posts WHERE user_id=?'
                ).get(id).n;

                target.followers = db.prepare(
                    'SELECT count(*) n FROM follows WHERE following_id=?'
                ).get(id).n;

                target.following = db.prepare(
                    'SELECT count(*) n FROM follows WHERE follower_id=?'
                ).get(id).n;

                target.is_following = !!db.prepare(`
                    SELECT id FROM follows WHERE follower_id=? AND following_id=?
                `).get(user.id, id);

                return send(200, { data: target });
            }

            // Списки подписчиков и подписок
const followList = path.match(/^\/api\/users\/(\d+)\/(followers|following)$/);

if (followList && method === 'GET') {
    const id = Number(followList[1]);
    const type = followList[2];

    if (!db.prepare('SELECT id FROM users WHERE id=?').get(id)) {
        missing();
    }

    let users;

    if (type === 'followers') {
        users = db.prepare(`
            SELECT u.id, u.username, u.display_name, u.bio
            FROM follows f
            JOIN users u ON u.id = f.follower_id
            WHERE f.following_id = ?
            ORDER BY u.username
        `).all(id);
    } else {
        users = db.prepare(`
            SELECT u.id, u.username, u.display_name, u.bio
            FROM follows f
            JOIN users u ON u.id = f.following_id
            WHERE f.follower_id = ?
            ORDER BY u.username
        `).all(id);
    }

    return send(200, { data: users });
}

            // Подписки
            
            const follow = path.match(/^\/api\/users\/(\d+)\/follow$/);

            if (follow && ['POST', 'DELETE'].includes(method)) {
                const targetId = Number(follow[1]);

                if (targetId === user.id) invalid('Нельзя подписаться на себя');

                if (!db.prepare('SELECT id FROM users WHERE id=?').get(targetId)) missing();

                if (method === 'POST') {
                    db.prepare(`
                        INSERT OR IGNORE INTO follows(follower_id, following_id)
                        VALUES (?, ?)
                    `).run(user.id, targetId);
                } else {
                    db.prepare(`
                        DELETE FROM follows WHERE follower_id=? AND following_id=?
                    `).run(user.id, targetId);
                }

                return send(200, { data: true });
            }

            // Лента публикаций
            if (path === '/api/posts' && method === 'GET') {
                const page = Number(url.searchParams.get('page') || 1);
                const q = (url.searchParams.get('q') || '').trim();

                if (!Number.isSafeInteger(page) || page < 1) {
                    invalid('Некорректная страница');
                }

                const where = [];
                const values = [];

                if (q) {
                    where.push('(p.content LIKE ? OR u.username LIKE ? OR u.display_name LIKE ?)');
                    values.push('%' + q + '%', '%' + q + '%', '%' + q + '%');
                }

                const clause = where.length ? 'WHERE ' + where.join(' AND ') : '';

                const total = db.prepare(`
                    SELECT count(*) n
                    FROM posts p JOIN users u ON u.id=p.user_id
                    ${clause}
                `).get(...values).n;

                const posts = db.prepare(`
                    SELECT p.id, p.user_id, p.content, p.created_at,
                           u.username, u.display_name,
                           (SELECT count(*) FROM likes l WHERE l.post_id=p.id) AS likes_count,
                           (SELECT count(*) FROM comments c WHERE c.post_id=p.id) AS comments_count,
                           EXISTS(SELECT 1 FROM likes l
                                  WHERE l.post_id=p.id AND l.user_id=?) AS liked
                    FROM posts p
                    JOIN users u ON u.id=p.user_id
                    ${clause}
                    ORDER BY p.created_at DESC, p.id DESC
                    LIMIT 10 OFFSET ?
                `).all(user.id, ...values, (page - 1) * 10);

                return send(200, {
                    data: posts,
                    meta: { page, perPage: 10, total }
                });
            }

            // Создание публикации
            if (path === '/api/posts' && method === 'POST') {
                const content = postFields(await readJson(req));

                const id = Number(db.prepare(`
                    INSERT INTO posts(user_id, content) VALUES (?, ?)
                `).run(user.id, content).lastInsertRowid);

                return send(201, {
                    data: db.prepare(`
                        SELECT p.*, u.username, u.display_name
                        FROM posts p JOIN users u ON u.id=p.user_id
                        WHERE p.id=?
                    `).get(id)
                });
            }

            // Операции с отдельной публикацией
            const post = path.match(/^\/api\/posts\/(\d+)$/);

            if (post) {
                const id = Number(post[1]);
                const row = db.prepare('SELECT * FROM posts WHERE id=?').get(id);

                if (!row) missing();

                if (method === 'PUT') {
                    if (row.user_id !== user.id && !admin) {
                        fail(403, 'FORBIDDEN', 'Можно редактировать только свои публикации');
                    }

                    const content = postFields(await readJson(req));

                    db.prepare(`
                        UPDATE posts SET content=?, updated_at=CURRENT_TIMESTAMP
                        WHERE id=?
                    `).run(content, id);

                    return send(200, { data: true });
                }

                if (method === 'DELETE') {
                    if (row.user_id !== user.id && !admin) {
                        fail(403, 'FORBIDDEN', 'Можно удалять только свои публикации');
                    }

                    db.prepare('DELETE FROM posts WHERE id=?').run(id);
                    return send(200, { data: true });
                }
            }

            // Лайки
            const like = path.match(/^\/api\/posts\/(\d+)\/like$/);

            if (like && ['POST', 'DELETE'].includes(method)) {
                const id = Number(like[1]);

                if (!db.prepare('SELECT id FROM posts WHERE id=?').get(id)) missing();

                if (method === 'POST') {
                    db.prepare(`
                        INSERT OR IGNORE INTO likes(post_id, user_id) VALUES (?, ?)
                    `).run(id, user.id);
                } else {
                    db.prepare(`
                        DELETE FROM likes WHERE post_id=? AND user_id=?
                    `).run(id, user.id);
                }

                const count = db.prepare(
                    'SELECT count(*) n FROM likes WHERE post_id=?'
                ).get(id).n;

                return send(200, { data: { liked: method === 'POST', likes_count: count } });
            }

            // Комментарии
            const comments = path.match(/^\/api\/posts\/(\d+)\/comments$/);

            if (comments) {
                const postId = Number(comments[1]);

                if (!db.prepare('SELECT id FROM posts WHERE id=?').get(postId)) missing();

                if (method === 'GET') {
                    const data = db.prepare(`
                        SELECT c.id, c.post_id, c.user_id, c.content, c.created_at,
                               u.username, u.display_name
                        FROM comments c
                        JOIN users u ON u.id=c.user_id
                        WHERE c.post_id=?
                        ORDER BY c.id ASC
                    `).all(postId);

                    return send(200, { data });
                }

                if (method === 'POST') {
                    const content = commentFields(await readJson(req));

                    const id = Number(db.prepare(`
                        INSERT INTO comments(post_id, user_id, content)
                        VALUES (?, ?, ?)
                    `).run(postId, user.id, content).lastInsertRowid);

                    return send(201, {
                        data: db.prepare(`
                            SELECT c.*, u.username, u.display_name
                            FROM comments c JOIN users u ON u.id=c.user_id
                            WHERE c.id=?
                        `).get(id)
                    });
                }
            }

            // Удаление комментария
            const comment = path.match(/^\/api\/comments\/(\d+)$/);

            if (comment && method === 'DELETE') {
                const row = db.prepare('SELECT * FROM comments WHERE id=?')
                    .get(Number(comment[1]));

                if (!row) missing();

                if (row.user_id !== user.id && !admin) {
                    fail(403, 'FORBIDDEN', 'Нельзя удалить чужой комментарий');
                }

                db.prepare('DELETE FROM comments WHERE id=?').run(row.id);
                return send(200, { data: true });
            }

            // Административные маршруты
            if (path === '/api/admin/users' && method === 'GET') {
                requireAdmin();

                return send(200, {
                    data: db.prepare(`
                        SELECT id, email, username, display_name, role
                        FROM users ORDER BY id DESC
                    `).all()
                });
            }

            const adminUser = path.match(/^\/api\/admin\/users\/(\d+)$/);

            if (adminUser && method === 'DELETE') {
                requireAdmin();

                const id = Number(adminUser[1]);

                if (id === user.id) invalid('Нельзя удалить собственный аккаунт');

                if (!db.prepare('SELECT id FROM users WHERE id=?').get(id)) missing();

                db.prepare('DELETE FROM users WHERE id=?').run(id);
                return send(200, { data: true });
            }

            missing();

        } catch (error) {
            if (!error.status) console.error(error);

            send(error.status || 500, {
                error: {
                    code: error.status ? error.code : 'INTERNAL_ERROR',
                    message: error.status ? error.message : 'Ошибка сервера'
                }
            });
        }
    });

    server.on('close', () => db.close());

    return server;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
    createApp({
        dbPath: process.env.DB_PATH || 'plush.sqlite',
        adminEmail: process.env.ADMIN_EMAIL,
        adminPassword: process.env.ADMIN_PASSWORD,
        secure: process.env.COOKIE_SECURE === 'true'
    }).listen(Number(process.env.PORT || 3000), '0.0.0.0', () => {
        console.log('PLUSH started');
    });
}
