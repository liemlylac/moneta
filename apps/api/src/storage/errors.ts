export type StorageErrorKind = 'already_exists' | 'conflict' | 'not_found' | 'unavailable';

export class StorageError extends Error {
  constructor(
    readonly kind: StorageErrorKind,
    message: string = kind,
  ) {
    super(message);
    this.name = new.target.name;
  }
}

export class AlreadyExistsError extends StorageError {
  constructor() {
    super('already_exists');
  }
}

export class ConflictError extends StorageError {
  constructor() {
    super('conflict');
  }
}

export class NotFoundError extends StorageError {
  constructor() {
    super('not_found');
  }
}

export class UnavailableError extends StorageError {
  constructor(message?: string) {
    super('unavailable', message);
  }
}
