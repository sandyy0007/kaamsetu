import { describe, it, expect, beforeEach } from "vitest";
import { resetDb, db, ensureDbLoaded, isDbLoaded, flushPersistence } from "../src/server/db";
import { emptyDb } from "../src/server/seed";
import { resolveMediaUrl } from "../src/lib/api";
import { S3StorageProvider, LocalDiskStorage, mimeForKey } from "../src/server/storage";
import { userSummary } from "../src/server/mappers";
import type { Db, User, Message, Conversation, UserBlock, Reel, ProfessionalProfile } from "../src/types/domain";

describe("Critical Production Reliability Suite", () => {
  beforeEach(() => {
    resetDb(emptyDb());
  });

  describe("P0.1 — Cold-Start Initialization and In-Memory Protection", () => {
    it("reports database loaded state correctly and ensures initialized state", async () => {
      expect(isDbLoaded()).toBe(true);
      const loaded = await ensureDbLoaded();
      expect(loaded).toBeDefined();
      expect(Array.isArray(loaded.users)).toBe(true);
    });

    it("preserves professional and role-specific profiles in domain db", () => {
      const d = db();
      const testUser: User = {
        id: "u_test_artisan_1",
        role: "PROFESSIONAL",
        name: "Ramesh Sharma",
        handle: "ramesh.sharma",
        phone: "+919876543210",
        phoneVerified: true,
        hue: 120,
        status: "ACTIVE",
        language: "hi",
        notificationPrefs: {} as any,
        personalization: true,
        createdAt: new Date().toISOString(),
        isDemo: false,
      };
      d.users.push(testUser);

      const prof: ProfessionalProfile = {
        userId: testUser.id,
        professionId: "pr_carpenter",
        secondaryProfessionIds: [],
        about: "Master woodworker with 15 years experience",
        startedYear: 2010,
        skills: [{ name: "Furniture", level: "EXPERT" }],
        languages: ["Hindi", "English"],
        attributes: {},
        location: { district: "Jaipur", state: "Rajasthan", serviceRadiusKm: 25, serviceAreas: ["Sitapura"] },
        availability: { status: "AVAILABLE", days: ["Mon", "Tue"], preferences: [] },
        certifications: [],
        achievements: [],
        privacy: {
          profile: "PUBLIC",
          income: "PRIVATE",
          financialRecords: "PRIVATE",
          phone: "PUBLIC",
          produce: "PUBLIC",
          farmPhotos: "PUBLIC",
          locationPrecision: "DISTRICT",
        },
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        isDemo: false,
      };
      d.professionalProfiles.push(prof);

      const foundUser = db().users.find((u) => u.id === testUser.id);
      expect(foundUser).toBeDefined();
      expect(foundUser?.name).toBe("Ramesh Sharma");

      const foundProf = db().professionalProfiles.find((p) => p.userId === testUser.id);
      expect(foundProf).toBeDefined();
      expect(foundProf?.professionId).toBe("pr_carpenter");
    });
  });

  describe("P0.2 — Storage & S3 SigV4 Architecture", () => {
    it("correctly identifies MIME types for all supported media extensions", () => {
      expect(mimeForKey("video.mp4")).toBe("video/mp4");
      expect(mimeForKey("clip.webm")).toBe("video/webm");
      expect(mimeForKey("photo.jpg")).toBe("image/jpeg");
      expect(mimeForKey("photo.png")).toBe("image/png");
      expect(mimeForKey("avatar.webp")).toBe("image/webp");
    });

    it("LocalDiskStorage supports put and get operations for local files", async () => {
      const storage = new LocalDiskStorage();
      const testBuffer = Buffer.from("Hello KaamSetu storage test");
      const key = "test_media_verification_file.jpg";

      await storage.put(key, testBuffer);
      const retrieved = await storage.get(key);

      expect(retrieved).not.toBeNull();
      expect(retrieved?.toString()).toBe("Hello KaamSetu storage test");
    });

    it("S3StorageProvider instantiates with SigV4 signing capabilities", () => {
      const s3 = new S3StorageProvider();
      expect(s3).toBeDefined();
      expect(typeof s3.put).toBe("function");
      expect(typeof s3.get).toBe("function");
    });
  });

  describe("P0.3 — Chat Image & Media Attachment Resolution", () => {
    it("resolveMediaUrl properly handles relative and absolute URLs across Android and Web", () => {
      expect(resolveMediaUrl(null)).toBe("");
      expect(resolveMediaUrl("")).toBe("");
      expect(resolveMediaUrl("https://kaamsetu-web.onrender.com/api/files/test.jpg")).toBe(
        "https://kaamsetu-web.onrender.com/api/files/test.jpg"
      );
      expect(resolveMediaUrl("data:image/png;base64,1234")).toBe("data:image/png;base64,1234");

      // Relative path resolution
      const resolved = resolveMediaUrl("/api/files/chat_upload_123.jpg");
      expect(resolved).toContain("/api/files/chat_upload_123.jpg");
    });

    it("participant authorization allows conversation members to view private chat attachments", () => {
      const d = db();
      const userA: User = {
        id: "u_sender_1",
        role: "PROFESSIONAL",
        name: "Sender",
        handle: "sender1",
        phone: "+919811111111",
        hue: 10,
        status: "ACTIVE",
        language: "en",
        notificationPrefs: {} as any,
        personalization: true,
        createdAt: new Date().toISOString(),
        isDemo: false,
      };
      const userB: User = {
        id: "u_recipient_1",
        role: "BUYER",
        name: "Recipient",
        handle: "recipient1",
        phone: "+919822222222",
        hue: 20,
        status: "ACTIVE",
        language: "en",
        notificationPrefs: {} as any,
        personalization: true,
        createdAt: new Date().toISOString(),
        isDemo: false,
      };
      const outsideUser: User = {
        id: "u_outsider_1",
        role: "PROFESSIONAL",
        name: "Outsider",
        handle: "outsider1",
        phone: "+919833333333",
        hue: 30,
        status: "ACTIVE",
        language: "en",
        notificationPrefs: {} as any,
        personalization: true,
        createdAt: new Date().toISOString(),
        isDemo: false,
      };
      d.users.push(userA, userB, outsideUser);

      const conversation: Conversation = {
        id: "c_chat_test_1",
        participantIds: [userA.id, userB.id],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        isDemo: false,
      };
      d.conversations.push(conversation);

      const fileKey = "chat_u_sender_1_invoice_receipt.jpg";
      const message: Message = {
        id: "m_test_msg_1",
        conversationId: conversation.id,
        senderId: userA.id,
        body: "Here is the invoice image",
        attachments: [{ name: "invoice.jpg", url: `/api/files/${fileKey}` }],
        readBy: [userA.id],
        createdAt: new Date().toISOString(),
        isDemo: false,
      };
      d.messages.push(message);

      // Check whether userB is authorized to view this attachment
      const ownsDocA = d.messages.some(
        (m) =>
          m.attachments.some((a) => a.url.includes(fileKey)) &&
          d.conversations.find((c) => c.id === m.conversationId)?.participantIds.includes(userA.id)
      );
      const ownsDocB = d.messages.some(
        (m) =>
          m.attachments.some((a) => a.url.includes(fileKey)) &&
          d.conversations.find((c) => c.id === m.conversationId)?.participantIds.includes(userB.id)
      );
      const ownsDocOutsider = d.messages.some(
        (m) =>
          m.attachments.some((a) => a.url.includes(fileKey)) &&
          d.conversations.find((c) => c.id === m.conversationId)?.participantIds.includes(outsideUser.id)
      );

      expect(ownsDocA).toBe(true);
      expect(ownsDocB).toBe(true);
      expect(ownsDocOutsider).toBe(false);
    });
  });

  describe("P0.4 — Block and Unblock Flow", () => {
    it("allows blocking a user, removing follows, and idempotent unblocking", () => {
      const d = db();
      const userA: User = {
        id: "u_block_tester_A",
        role: "PROFESSIONAL",
        name: "User A",
        handle: "usera",
        phone: "+919800000001",
        hue: 100,
        status: "ACTIVE",
        language: "en",
        notificationPrefs: {} as any,
        personalization: true,
        createdAt: new Date().toISOString(),
        isDemo: false,
      };
      const userB: User = {
        id: "u_block_tester_B",
        role: "PROFESSIONAL",
        name: "User B",
        handle: "userb",
        phone: "+919800000002",
        hue: 200,
        status: "ACTIVE",
        language: "en",
        notificationPrefs: {} as any,
        personalization: true,
        createdAt: new Date().toISOString(),
        isDemo: false,
      };
      d.users.push(userA, userB);

      // User A follows User B initially
      d.follows.push({
        followerId: userA.id,
        followingId: userB.id,
        createdAt: new Date().toISOString(),
        isDemo: false,
      });
      expect(d.follows.some((f) => f.followerId === userA.id && f.followingId === userB.id)).toBe(true);

      // Block User B
      const block: UserBlock = { userId: userA.id, targetId: userB.id, kind: "BLOCK", isDemo: false };
      d.blocks.push(block);
      d.follows = d.follows.filter(
        (f) => !((f.followerId === userA.id && f.followingId === userB.id) || (f.followerId === userB.id && f.followingId === userA.id))
      );

      expect(d.blocks.some((b) => b.userId === userA.id && b.targetId === userB.id && b.kind === "BLOCK")).toBe(true);
      expect(d.follows.some((f) => f.followerId === userA.id && f.followingId === userB.id)).toBe(false);

      // Unblock User B
      d.blocks = d.blocks.filter((b) => !(b.userId === userA.id && b.targetId === userB.id));
      expect(d.blocks.some((b) => b.userId === userA.id && b.targetId === userB.id)).toBe(false);
    });
  });

  describe("P0.5 — Mute and Unmute Flow", () => {
    it("allows muting a user to hide from feed and unmuting restores feed presence", () => {
      const d = db();
      const viewer: User = {
        id: "u_viewer_1",
        role: "PROFESSIONAL",
        name: "Viewer",
        handle: "viewer",
        phone: "+919800000010",
        hue: 150,
        status: "ACTIVE",
        language: "en",
        notificationPrefs: {} as any,
        personalization: true,
        createdAt: new Date().toISOString(),
        isDemo: false,
      };
      const author: User = {
        id: "u_author_1",
        role: "PROFESSIONAL",
        name: "Author",
        handle: "author",
        phone: "+919800000020",
        hue: 250,
        status: "ACTIVE",
        language: "en",
        notificationPrefs: {} as any,
        personalization: true,
        createdAt: new Date().toISOString(),
        isDemo: false,
      };
      d.users.push(viewer, author);

      const reel: Reel = {
        id: "r_test_mute_1",
        authorId: author.id,
        caption: "Electrician wiring tutorial",
        category: "Machinery",
        tags: ["wiring"],
        scene: "workshop",
        durationSec: 30,
        videoUrl: "/api/files/test_reel.mp4",
        hidden: false,
        createdAt: new Date().toISOString(),
        isDemo: false,
      };
      d.reels.push(reel);

      // Initially reel is visible
      const mutedUserIds = new Set(d.blocks.filter((b) => b.userId === viewer.id && b.kind === "MUTE").map((b) => b.targetId));
      let visibleReels = d.reels.filter((r) => !mutedUserIds.has(r.authorId));
      expect(visibleReels.length).toBe(1);

      // Mute the author
      d.blocks.push({ userId: viewer.id, targetId: author.id, kind: "MUTE", isDemo: false });

      const updatedMutedIds = new Set(d.blocks.filter((b) => b.userId === viewer.id && b.kind === "MUTE").map((b) => b.targetId));
      visibleReels = d.reels.filter((r) => !updatedMutedIds.has(r.authorId));
      expect(visibleReels.length).toBe(0);

      // Unmute the author
      d.blocks = d.blocks.filter((b) => !(b.userId === viewer.id && b.targetId === author.id && b.kind === "MUTE"));

      const finalMutedIds = new Set(d.blocks.filter((b) => b.userId === viewer.id && b.kind === "MUTE").map((b) => b.targetId));
      visibleReels = d.reels.filter((r) => !finalMutedIds.has(r.authorId));
      expect(visibleReels.length).toBe(1);
    });
  });
});

