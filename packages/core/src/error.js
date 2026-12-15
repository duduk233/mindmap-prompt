import { isEnglish } from './i18n.js'

export class HttpError extends Error {
  constructor(status, message, messageEn) {
    super(message)
    this.name = 'HttpError'
    this.status = status
    if (typeof messageEn === 'string' && messageEn) this.messageEn = messageEn
  }
}

export function badRequest(message, messageEn) {
  return new HttpError(400, message, messageEn)
}

/** Return an English HttpError when the caller's locale is English and a translation exists. */
export function localizeError(error, locale) {
  if (!(error instanceof HttpError) || !isEnglish(locale) || typeof error.messageEn !== 'string') return error
  return new HttpError(error.status, error.messageEn)
}
