// The check must send the response on failure.
export const requestGuard = check => async (req, res, next) => {
  if (await check(req, res)) next()
}
