/** One interface to the app's data: the Mac's API, or the phone's own copy. */
import { isPhoneMode } from "./mode";
import { phoneData } from "./phone";
import { serverData } from "./server";

export const getData = () => (isPhoneMode() ? phoneData : serverData);
