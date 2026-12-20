import { Body, Controller, HttpCode, Post } from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import { ClientIp, Public, ZodPipe } from "../common/http.js";
import { AuthService, loginSchema, refreshSchema, registerSchema, type LoginInput, type RegisterInput } from "./auth.service.js";

// Ten attempts a minute per address on top of the per-account lockout.
const STRICT = { default: { limit: 10, ttl: 60_000 } };

@Controller("v1/auth")
@Public()
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Post("register")
  @Throttle(STRICT)
  register(@Body(new ZodPipe(registerSchema)) body: RegisterInput, @ClientIp() ip?: string) {
    return this.auth.register(body, ip);
  }

  @Post("login")
  @HttpCode(200)
  @Throttle(STRICT)
  login(@Body(new ZodPipe(loginSchema)) body: LoginInput, @ClientIp() ip?: string) {
    return this.auth.login(body, ip);
  }

  @Post("refresh")
  @HttpCode(200)
  @Throttle(STRICT)
  refresh(@Body(new ZodPipe(refreshSchema)) body: { refreshToken: string }) {
    return this.auth.refresh(body.refreshToken);
  }

  @Post("logout")
  @HttpCode(204)
  async logout(@Body(new ZodPipe(refreshSchema)) body: { refreshToken: string }) {
    await this.auth.logout(body.refreshToken);
  }
}
