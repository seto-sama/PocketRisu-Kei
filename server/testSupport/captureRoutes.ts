export function captureRoutes(register: (app: any) => void) {
  const routes = new Map<string, Function>()
  const app: any = new Proxy(
    {},
    {
      get:
        (_target, method: string) =>
        (path: string, ...handlers: Function[]) => {
          routes.set(`${method.toUpperCase()} ${path}`, handlers.at(-1)!)
          return app
        },
    },
  )
  register(app)
  return (method: string, path: string) => {
    const handler = routes.get(`${method.toUpperCase()} ${path}`)
    if (!handler) throw new Error(`Missing test route: ${method} ${path}`)
    return handler
  }
}
