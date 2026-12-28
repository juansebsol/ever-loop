/** Names and addresses, also for the browser. */

export const BACKUP_KEY = "EVERLOOP_BACKUP_TOKEN";
/** It is always called the same, so that it is found again with the key alone. */
export const BACKUP_NAME = "ever-loop-backup";
export const NEW_REPOSITORY_PAGE = `https://github.com/new?name=${BACKUP_NAME}&visibility=private`;
/** Without an end, because the key file has to work in a year too. It can only reach the one repository. */
export const BACKUP_KEY_PAGE = "https://github.com/settings/personal-access-tokens/new?name=EverLoop+backup&expires_in=none&contents=write";
