import { describe, expect, it } from "vitest";
import { pickOneInquiryIdPerFhJob } from "./db";

describe("pickOneInquiryIdPerFhJob", () => {
  it("keeps only the first inquiry per fhJobId", () => {
    const ids = pickOneInquiryIdPerFhJob([
      { inquiryId: 10, fhJobId: 1 },
      { inquiryId: 11, fhJobId: 1 }, // Gmail ignored sibling
      { inquiryId: 12, fhJobId: 2 },
      { inquiryId: 13, fhJobId: 2 },
      { inquiryId: 14, fhJobId: 3 },
    ]);
    expect(ids).toEqual([10, 12, 14]);
  });

  it("skips invalid fhJobId and respects limit", () => {
    const ids = pickOneInquiryIdPerFhJob(
      [
        { inquiryId: 1, fhJobId: null },
        { inquiryId: 2, fhJobId: 0 },
        { inquiryId: 3, fhJobId: 9 },
        { inquiryId: 4, fhJobId: 8 },
        { inquiryId: 5, fhJobId: 7 },
      ],
      2
    );
    expect(ids).toEqual([3, 4]);
  });
});
