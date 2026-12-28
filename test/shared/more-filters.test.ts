import { describe, expect, it } from "vitest";
import { withMoreType } from "../../src/shared/more-filters";

describe("Movies & TV filters: choosing what to show", () => {
  it("drops a genre the chosen type does not have", () => {
    for (const genre of ["Horror", "Romance", "Thriller"])
      expect(withMoreType({ sort: "popular", genre }, "TV")).toEqual({
        sort: "popular",
        type: "TV",
      });
    expect(withMoreType({ sort: "popular", genre: "Kids" }, "MOVIE")).toEqual({
      sort: "popular",
      type: "MOVIE",
    });
  });

  it("keeps every other filter", () => {
    const filters = { sort: "rated", genre: "Drama", year: 2024 } as const;
    expect(withMoreType(filters, "TV")).toEqual({ ...filters, type: "TV" });
    expect(withMoreType({ ...filters, type: "TV" }, undefined)).toEqual(filters);
  });
});
