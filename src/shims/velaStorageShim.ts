// Web preview shim for Xiaomi Vela OS '@system.storage' module
interface StorageGetOpts {
  key: string;
  success?: (data: string) => void;
  fail?: (data: string, code: number) => void;
}

interface StorageSetOpts {
  key: string;
  value: string;
  success?: () => void;
  fail?: (data: string, code: number) => void;
}

interface StorageDeleteOpts {
  key: string;
  success?: () => void;
  fail?: (data: string, code: number) => void;
}

const velaStorageShim = {
  get(opts: StorageGetOpts) {
    try {
      const val = typeof localStorage !== 'undefined' ? localStorage.getItem(opts.key) : null;
      opts.success?.(val ?? '');
    } catch {
      opts.fail?.('localStorage unavailable', 200);
    }
  },
  set(opts: StorageSetOpts) {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(opts.key, opts.value);
      }
      opts.success?.();
    } catch {
      opts.fail?.('localStorage write failed', 200);
    }
  },
  delete(opts: StorageDeleteOpts) {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem(opts.key);
      }
      opts.success?.();
    } catch {
      opts.fail?.('localStorage delete failed', 200);
    }
  },
};

export default velaStorageShim;
