import { hash, verify } from '@node-rs/argon2';
import { InputError } from '../errors.ts';

export const MIN_PASSWORD = 10;

export function hashPassword(password: string): Promise<string> {
	if (typeof password !== 'string' || [...password].length < MIN_PASSWORD) {
		throw new InputError(`Use a password of at least ${MIN_PASSWORD} characters.`);
	}
	if (password.length > 1000) throw new InputError('That password is too long.');
	// The library's default is argon2id.
	return hash(password);
}

export function verifyPassword(passwordHash: string, password: string): Promise<boolean> {
	return verify(passwordHash, password);
}
