import express from 'express'
import { BINARY_MESSAGE_CONTENT_TYPE } from './utils/binaryHttp.js'

function installAuthenticatedBodyParsing(app, { downloadable }) {
  app.use(
    '/api',
    (req, res, next) => {
      if (!req.is(['application/json', 'text/plain', BINARY_MESSAGE_CONTENT_TYPE])) return next()
      return downloadable(req, res, next)
    },
    express.json({ limit: '100mb' }),
    express.text({ limit: '100mb' }),
  )
}

export { installAuthenticatedBodyParsing }
