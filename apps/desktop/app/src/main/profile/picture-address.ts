import { OAUTH_START_URL } from '../config.ts';

/** Where the website keeps the pictures that people have uploaded. */
const FOLDER = `${new URL(OAUTH_START_URL).origin}/storage/v1/object/public/avatars/`;
/** Plain names of folders and of a file. None begins with a dot. */
const NAME = /^[\w-][\w.-]{0,99}(?:\/[\w-][\w.-]{0,99}){0,3}$/;

/**
 * The address as it is, if it leads to one of our own pictures, or null. It is
 * compared letter by letter, so nothing in it can lead anywhere else.
 */
export const pictureAddress = (value: unknown): string | null =>
  typeof value === 'string' &&
  value.startsWith(FOLDER) &&
  NAME.test(value.slice(FOLDER.length)) &&
  new URL(value).href === value
    ? value
    : null;
