import { CallHandler, ExecutionContext, HttpException, Injectable, NestInterceptor } from "@nestjs/common";
import type { Request } from "express";
import { Observable, tap } from "rxjs";
import { loginMetaFromRequest } from "../auth/request-client-meta";
import type { JwtUser } from "../auth/jwt-user";
import { AuditService, type AuditClientMeta } from "./audit.service";

type AuthedRequest = Request & { user?: JwtUser };

const MAX_USER_AGENT = 200;

export function auditClientMeta(req: Request): AuditClientMeta {
  try {
    const meta = loginMetaFromRequest(req);
    return {
      userAgent: meta.userAgent ? meta.userAgent.slice(0, MAX_USER_AGENT) : undefined,
      ipHash: meta.ipHash,
    };
  } catch {
    return {};
  }
}

@Injectable()
export class AuditInterceptor implements NestInterceptor {
  constructor(private readonly audit: AuditService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const http = context.switchToHttp();
    const req = http.getRequest<AuthedRequest>();

    return next.handle().pipe(
      tap({
        next: (responseBody) => {
          void this.audit.recordFromHttp(
            req.user,
            req.method,
            req.originalUrl ?? req.url,
            req.body,
            responseBody,
            auditClientMeta(req),
          );
        },
        error: (err: unknown) => {
          if (err instanceof HttpException && err.getStatus() === 403) {
            void this.audit.recordDeniedFromHttp(req.user, req.method, req.originalUrl ?? req.url, 403, auditClientMeta(req));
          }
        },
      }),
    );
  }
}
