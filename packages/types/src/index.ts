export type JsonPrimitive = boolean | number | string | null;

export type JsonValue =
  | JsonPrimitive
  | JsonValue[]
  | {
      [key: string]: JsonValue;
    };

export type JsonObject = {
  [key: string]: JsonValue;
};

export type MaybePromise<T> = T | Promise<T>;

export type StringMap = Record<string, string | string[] | undefined>;
