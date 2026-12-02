import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/server/db";
import { env, resetEnvCache } from "@/server/env";
import { getSmsProvider } from "@/server/sms";
import type { Me } from "@/types/dto";
import { call, fresh } from "./helpers";

describe("OTP-Free Password-Based Authentication (OTP_ENABLED=false)", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    delete process.env.OTP_ENABLED;
    resetEnvCache();
    fresh();
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    resetEnvCache();
    vi.restoreAllMocks();
  });

  it("defaults OTP_ENABLED to false", () => {
    expect(env().OTP_ENABLED).toBe(false);
  });

  it("exposes otpEnabled: false via GET /auth/config", async () => {
    const res = await call<{ otpEnabled: boolean }>("GET", "/auth/config");
    expect(res.status).toBe(200);
    expect(res.data.otpEnabled).toBe(false);
  });

  it("registers using email + password directly without OTP and sets session cookie", async () => {
    const smsSpy = vi.spyOn(getSmsProvider(), "sendOtp");

    const res = await call<Me>("POST", "/auth/register", {
      body: {
        role: "BUYER",
        name: "Email Only Buyer",
        email: "EmailBuyer@Example.com",
        password: "Password#123",
        district: "Jaipur",
      },
    });

    expect(res.status).toBe(200);
    expect(res.data.email).toBe("emailbuyer@example.com");
    expect(res.data.role).toBe("BUYER");
    expect((res.data as unknown as Record<string, unknown>).challengeId).toBeUndefined();
    expect(res.headers.get("set-cookie")).toContain("HttpOnly");
    expect(smsSpy).not.toHaveBeenCalled();

    // Can immediately perform authenticated actions without OTP verification
    const meRes = await call<Me>("GET", "/auth/me", { as: res.data.id });
    expect(meRes.status).toBe(200);
    expect(meRes.data.id).toBe(res.data.id);
  });

  it("registers using mobile number + password directly without OTP and allows creating listings", async () => {
    const smsSpy = vi.spyOn(getSmsProvider(), "sendOtp");

    const res = await call<Me>("POST", "/auth/register", {
      body: {
        role: "FARMER",
        name: "Mobile Only Farmer",
        phone: "+91 98765 43210",
        password: "Password#123",
        district: "Churu",
      },
    });

    expect(res.status).toBe(200);
    expect(res.data.phone).toBe("9876543210");
    expect(res.data.role).toBe("FARMER");
    expect(smsSpy).not.toHaveBeenCalled();

    // Sensitive capability (listing:create) is not blocked when OTP is disabled
    const listing = await call("POST", "/listings", {
      as: res.data.id,
      body: {
        crop: "Mustard",
        variety: "RH-749",
        quantity: 20,
        unit: "QUINTAL",
        expectedPrice: 5600,
        district: "Churu",
        state: "Rajasthan",
        harvestDate: "2026-04-01",
        grade: "A",
        method: "Traditional",
        description: "Fresh harvest",
      },
    });
    expect(listing.status).toBe(200);
  });

  it("registers using both email and mobile number + password, and logs in with either", async () => {
    const reg = await call<Me>("POST", "/auth/register", {
      body: {
        role: "PROFESSIONAL",
        name: "Dual Auth Electrician",
        email: "dual.elec@example.com",
        phone: "9812345678",
        password: "StrongPassword#99",
        professionId: "pr_electrician",
        district: "Sikar",
      },
    });
    expect(reg.status).toBe(200);
    expect(reg.data.email).toBe("dual.elec@example.com");
    expect(reg.data.phone).toBe("9812345678");

    // Login with email + password
    const loginEmail = await call<Me>("POST", "/auth/login", {
      body: { identifier: "DUAL.ELEC@EXAMPLE.COM", password: "StrongPassword#99" },
    });
    expect(loginEmail.status).toBe(200);
    expect(loginEmail.data.id).toBe(reg.data.id);

    // Login with mobile number + password (formatted with +91)
    const loginPhone = await call<Me>("POST", "/auth/login", {
      body: { identifier: "+91 98123 45678", password: "StrongPassword#99" },
    });
    expect(loginPhone.status).toBe(200);
    expect(loginPhone.data.id).toBe(reg.data.id);
  });

  it("rejects registration without a password when OTP_ENABLED=false", async () => {
    const res = await call("POST", "/auth/register", {
      body: {
        role: "FARMER",
        name: "No Password User",
        phone: "9899999991",
      },
    });
    expect(res.status).toBe(400);
    expect(res.error?.message).toContain("Password is required");
  });

  it("rejects duplicate email and duplicate mobile number on registration", async () => {
    const first = await call<Me>("POST", "/auth/register", {
      body: {
        role: "BUYER",
        name: "First User",
        email: "unique@example.com",
        phone: "9877777771",
        password: "Password#123",
      },
    });
    expect(first.status).toBe(200);

    const dupEmail = await call("POST", "/auth/register", {
      body: {
        role: "BUYER",
        name: "Dup Email",
        email: "UNIQUE@example.com",
        password: "Password#123",
      },
    });
    expect(dupEmail.status).toBe(400);
    expect(dupEmail.error?.message).toContain("email already exists");

    const dupPhone = await call("POST", "/auth/register", {
      body: {
        role: "BUYER",
        name: "Dup Phone",
        phone: "+91 98777 77771",
        password: "Password#123",
      },
    });
    expect(dupPhone.status).toBe(400);
    expect(dupPhone.error?.message).toContain("phone already exists");
  });

  it("prevents account enumeration on invalid password vs unknown identifier", async () => {
    const wrongPw = await call("POST", "/auth/login", {
      body: { identifier: "ramesh.choudhary@demo.kisansetu.example", password: "WrongPassword!" },
    });
    const unknownEmail = await call("POST", "/auth/login", {
      body: { identifier: "nobody@example.com", password: "WrongPassword!" },
    });
    const unknownPhone = await call("POST", "/auth/login", {
      body: { identifier: "9999999999", password: "WrongPassword!" },
    });

    expect(wrongPw.status).toBe(401);
    expect(unknownEmail.status).toBe(401);
    expect(unknownPhone.status).toBe(401);
    expect(wrongPw.error?.message).toBe("Invalid email, mobile number, or password.");
    expect(unknownEmail.error?.message).toBe(wrongPw.error?.message);
    expect(unknownPhone.error?.message).toBe(wrongPw.error?.message);
  });

  it("allows existing users to log in with email or mobile number + password, and blocks passwordless accounts", async () => {
    // Existing seeded user via email
    const byEmail = await call<Me>("POST", "/auth/login", {
      body: { email: "ramesh.choudhary@demo.kisansetu.example", password: "Demo@12345" },
    });
    expect(byEmail.status).toBe(200);
    expect(byEmail.data.id).toBe("u_ramesh");

    // Existing seeded user via phone
    const byPhone = await call<Me>("POST", "/auth/login", {
      body: { identifier: "9000010001", password: "Demo@12345" },
    });
    expect(byPhone.status).toBe(200);
    expect(byPhone.data.id).toBe("u_ramesh");

    // Existing legacy OTP-only account with no passwordHash cannot bypass password check
    const ramesh = db().users.find((u) => u.id === "u_ramesh")!;
    ramesh.passwordHash = undefined;
    const noHash = await call("POST", "/auth/login", {
      body: { identifier: "9000010001", password: "anything" },
    });
    expect(noHash.status).toBe(401);
  });

  it("disables all OTP and OTP-based password reset endpoints when OTP_ENABLED=false", async () => {
    const smsSpy = vi.spyOn(getSmsProvider(), "sendOtp");

    const otpReq = await call("POST", "/auth/otp/request", { body: { phone: "9876543210" } });
    expect(otpReq.status).toBe(403);

    const otpVerify = await call("POST", "/auth/otp/verify", { body: { challengeId: "otp_123", code: "123456" } });
    expect(otpVerify.status).toBe(403);

    const resetReq = await call("POST", "/auth/password/reset-request", { body: { identifier: "ramesh.choudhary@demo.kisansetu.example" } });
    expect(resetReq.status).toBe(403);

    const resetConf = await call("POST", "/auth/password/reset-confirm", {
      body: { challengeId: "otp_123", code: "123456", newPassword: "NewPassword#123" },
    });
    expect(resetConf.status).toBe(403);

    expect(smsSpy).not.toHaveBeenCalled();
  });

  it("enforces login rate limiting on auth bucket", async () => {
    for (let i = 0; i < 12; i++) {
      const r = await call("POST", "/auth/login", {
        body: { identifier: "nobody@example.com", password: "wrong" },
      });
      expect(r.status).toBe(401);
    }
    const limited = await call("POST", "/auth/login", {
      body: { identifier: "nobody@example.com", password: "wrong" },
    });
    expect(limited.status).toBe(429);
  });
});
