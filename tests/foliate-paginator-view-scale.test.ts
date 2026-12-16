// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import "../src/features/reader/foliate-js-runtime/paginator.js";

function createPaginator() {
    const paginator = document.createElement("foliate-paginator") as any;
    paginator.open({ dir: "ltr", sections: [], transformTarget: new EventTarget() });
    document.body.appendChild(paginator);
    return paginator;
}

describe("Foliate paginator geometric view scale", () => {
    it("uses the identity path at 1 and applies only scale at non-1 values", () => {
        const paginator = createPaginator();
        try {
            expect(paginator.viewScale).toBe(1);
            expect(paginator.viewScaleTransform).toBe("none");
            paginator.setAttribute("view-scale", "1.5");
            expect(paginator.viewScale).toBe(1.5);
            expect(paginator.viewScaleTransform).toBe("scale(1.5)");
            paginator.setAttribute("view-scale", "1");
            expect(paginator.viewScale).toBe(1);
            expect(paginator.viewScaleTransform).toBe("none");
        } finally {
            paginator.destroy?.();
        }
    });

    it("sanitizes invalid/zero scale attributes to identity", () => {
        const paginator = createPaginator();
        try {
            for (const value of ["0", "-2", "NaN", "Infinity", "not-a-number"]) {
                paginator.setAttribute("view-scale", value);
                expect(paginator.viewScale).toBe(1);
                expect(paginator.viewScaleTransform).toBe("none");
            }
        } finally {
            paginator.destroy?.();
        }
    });

    it("keeps stage metrics finite when container/section dimensions are zero", () => {
        const paginator = createPaginator();
        try {
            paginator.setAttribute("view-scale", "2");
            const metrics = paginator.stageMetrics;
            for (const key of ["width", "height", "scale", "maxPanX", "maxPanY", "panX", "panY"]) {
                expect(Number.isFinite(metrics[key])).toBe(true);
            }
            expect(metrics.scale).toBe(2);
        } finally {
            paginator.destroy?.();
        }
    });
});
