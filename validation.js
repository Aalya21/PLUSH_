
export class ApiError extends Error {
    constructor(status, code, message) {
        super(message);
        this.status = status;
        this.code = code;
    }
}

export const invalid = message => {
    throw new ApiError(400, 'VALIDATION_ERROR', message);
};

export function credentials(body) {
    const email = typeof body.email === 'string'
        ? body.email.trim().toLowerCase()
        : '';

    const password = body.password;

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
        invalid('Введите корректный email');
    }

    if (typeof password !== 'string' || password.length < 8 || password.length > 128) {
        invalid('Пароль должен содержать от 8 до 128 символов');
    }

    return { email, password };
}

export function postFields(body) {
    const content = typeof body.content === 'string'
        ? body.content.trim()
        : '';

    if (!content || content.length > 500) {
        invalid('Публикация должна содержать от 1 до 500 символов');
    }

    return content;
}

export function commentFields(body) {
    const content = typeof body.content === 'string'
        ? body.content.trim()
        : '';

    if (!content || content.length > 300) {
        invalid('Комментарий должен содержать от 1 до 300 символов');
    }

    return content;
}

export function profileFields(body) {
    const displayName = typeof body.display_name === 'string'
        ? body.display_name.trim()
        : '';

    const bio = typeof body.bio === 'string'
        ? body.bio.trim()
        : '';

    if (!displayName || displayName.length > 40) {
        invalid('Имя должно содержать от 1 до 40 символов');
    }

    if (bio.length > 160) {
        invalid('Описание профиля: не более 160 символов');
    }

    return { displayName, bio };
}

export function usernameField(value) {
    const username = typeof value === 'string'
        ? value.trim().toLowerCase()
        : '';

    if (!/^[a-z0-9_]{3,20}$/.test(username)) {
        invalid('Логин: от 3 до 20 символов, латинские буквы, цифры и _');
    }

    return username;
}
