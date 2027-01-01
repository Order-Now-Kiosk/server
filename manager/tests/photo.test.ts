import { test, expect } from "vitest";
import { formatOf } from "../src/photo";
const png = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]);
test("사진 형식과 파일 헤더가 모두 맞아야 한다", async () => {
  await expect(
    formatOf(new File([png], "a.png", { type: "image/png" })),
  ).resolves.toBe("image/png");
  await expect(
    formatOf(new File(["RIFF0000WEBP"], "a.webp", { type: "image/webp" })),
  ).resolves.toBe("image/webp");
  await expect(
    formatOf(new File(["not png"], "a.png", { type: "image/png" })),
  ).rejects.toThrow("PNG");
  await expect(
    formatOf(new File([png], "a.webp", { type: "image/webp" })),
  ).rejects.toThrow("PNG");
});
test("5MB 경계와 빈 파일", async () => {
  const limit = 5242880;
  const file = (size: number) =>
    new File([png, new Uint8Array(size - png.length)], "file.png", {
      type: "image/png",
    });
  await expect(formatOf(file(limit))).resolves.toBe("image/png");
  await expect(formatOf(file(limit + 1))).rejects.toThrow("5MB");
  await expect(formatOf(new File([], "a.png"))).rejects.toThrow("빈 파일");
});
